import { createHash, randomUUID } from "node:crypto";

import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  BatchGetCommand,
  DeleteCommand,
  type DynamoDBDocumentClient,
  PutCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { queryAll } from "@beesolve/dynamo-helpers";
import { splitArrayToChunks } from "@beesolve/helpers";
import * as v from "valibot";

import { errorStatuses, type ErrorStatus } from "./lib/errorGroups.ts";

export const clientErrorSources = ["window", "unhandledrejection", "manual"] as const;
export type ClientErrorSource = (typeof clientErrorSources)[number];

export const clientErrorLimits = {
  message: 1000,
  stack: 4000,
  url: 500,
  userAgent: 300,
  release: 100,
  viewport: 30,
  language: 35,
} as const;

export const reportBodySchema = v.object({
  /** Where the error was captured. */
  source: v.picklist(clientErrorSources),
  message: v.pipe(v.string(), v.maxLength(clientErrorLimits.message)),
  stack: v.optional(v.pipe(v.string(), v.maxLength(clientErrorLimits.stack))),
  /** `location.href` at the time of the error. */
  url: v.pipe(v.string(), v.maxLength(clientErrorLimits.url)),
  /** Free form app version, e.g. a git sha. */
  release: v.optional(v.pipe(v.string(), v.maxLength(clientErrorLimits.release))),
  /** Client-side timestamp in ms since epoch. The server timestamp orders items. */
  clientTime: v.optional(v.number()),
  viewport: v.optional(v.pipe(v.string(), v.maxLength(clientErrorLimits.viewport))),
  language: v.optional(v.pipe(v.string(), v.maxLength(clientErrorLimits.language))),
});
export type ReportBody = v.InferInput<typeof reportBodySchema>;

export const reportRateLimitPerHour = 100;

export const clientErrorEventSchema = v.object({
  pk: v.string(),
  sk: v.string(),
  ...reportBodySchema.entries,
  /** Id of the host app user, taken from the verified session. */
  userId: v.string(),
  fingerprint: v.string(),
  userAgent: v.string(),
  country: v.optional(v.string()),
  ttl: v.number(),
});
export type ClientErrorEvent = v.InferOutput<typeof clientErrorEventSchema>;

export const groupStatusSchema = v.object({
  pk: v.string(),
  sk: v.literal("state"),
  status: v.picklist(errorStatuses),
  changedAt: v.string(),
  /** E-mail of the dashboard user who changed the status. */
  changedBy: v.string(),
  ttl: v.number(),
});
export type GroupStatus = v.InferOutput<typeof groupStatusSchema>;

/**
 * Stable id of an error group: sha256 over the source, the message with digits and hex runs
 * collapsed and the first stack frame without line and column numbers.
 */
export function fingerprint(report: Pick<ReportBody, "source" | "message" | "stack">): string {
  const message = report.message.replace(/\b[0-9a-f]{8,}\b/gi, "#").replace(/\d+/g, "#");
  const frame = firstFrame(report.stack).replace(/:\d+(?::\d+)?(?=\)?\s*$)/, "");

  return createHash("sha256")
    .update([report.source, message, frame].join("\n"))
    .digest("hex")
    .slice(0, 16);
}

export class ClientErrorTable {
  private readonly dynamo: Pick<DynamoDBDocumentClient, "send">;
  private readonly tableName: string;
  private readonly ttlDays: number;

  constructor(props: {
    readonly dynamo: Pick<DynamoDBDocumentClient, "send">;
    readonly tableName: string;
    readonly ttlDays: number;
  }) {
    this.dynamo = props.dynamo;
    this.tableName = props.tableName;
    this.ttlDays = props.ttlDays;
  }

  async putEvent(props: {
    readonly report: ReportBody;
    readonly userId: string;
    readonly userAgent: string;
    readonly country?: string;
    readonly now: Date;
  }): Promise<void> {
    const timestamp = props.now.toISOString();

    await this.dynamo.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...props.report,
          pk: `DAY#${timestamp.slice(0, 10)}`,
          sk: `${timestamp}#${randomUUID()}`,
          userId: props.userId,
          fingerprint: fingerprint(props.report),
          userAgent: props.userAgent,
          country: props.country,
          ttl: this.ttlFrom(props.now),
        },
        ConditionExpression: "attribute_not_exists(pk) AND attribute_not_exists(sk)",
      }),
    );
  }

  /** Counts one report for the user in the current hour. Returns false once the hourly limit is reached. */
  async consumeRate(props: { readonly userId: string; readonly now: Date }): Promise<boolean> {
    const hour = props.now.toISOString().slice(0, 13);

    try {
      await this.dynamo.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `RATE#${props.userId}`, sk: hour },
          UpdateExpression: "ADD #count :one SET #ttl = :ttl",
          ConditionExpression: "attribute_not_exists(#count) OR #count < :limit",
          ExpressionAttributeNames: { "#count": "count", "#ttl": "ttl" },
          ExpressionAttributeValues: {
            ":one": 1,
            ":limit": reportRateLimitPerHour,
            ":ttl": Math.floor(props.now.getTime() / 1000) + 2 * 60 * 60,
          },
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }

  /** Events of the last `days` UTC days (today included), newest first. */
  async listDays(props: {
    readonly days: number;
    readonly now: Date;
  }): Promise<Array<ClientErrorEvent>> {
    const dayKeys = Array.from({ length: props.days }, (_, offset) =>
      new Date(props.now.getTime() - offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    );

    const perDay = await Promise.all(
      dayKeys.map((day) =>
        queryAll({
          dynamo: this.dynamo,
          input: {
            TableName: this.tableName,
            KeyConditionExpression: "pk = :pk",
            ExpressionAttributeValues: { ":pk": `DAY#${day}` },
            ScanIndexForward: false,
          },
        }),
      ),
    );

    return perDay.flat().map((item) => v.parse(clientErrorEventSchema, item));
  }

  /** Returns the status items that exist, keyed by fingerprint. Groups without an item are `new`. */
  async getStatuses(props: {
    readonly fingerprints: Array<string>;
  }): Promise<Record<string, GroupStatus>> {
    const unique = Array.from(new Set(props.fingerprints));
    const chunks = await Promise.all(
      splitArrayToChunks(unique, 100).map((batch) => this.batchGetStatuses(batch)),
    );

    return Object.fromEntries(
      chunks.flat().map((status) => [status.pk.slice("GROUP#".length), status]),
    );
  }

  /** `new` deletes the status item, every other status writes it with a fresh TTL. */
  async setStatus(props: {
    readonly fingerprint: string;
    readonly status: ErrorStatus;
    readonly changedBy: string;
    readonly now: Date;
  }): Promise<void> {
    const key = { pk: `GROUP#${props.fingerprint}`, sk: "state" };

    if (props.status === "new") {
      await this.dynamo.send(new DeleteCommand({ TableName: this.tableName, Key: key }));
      return;
    }

    await this.dynamo.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...key,
          status: props.status,
          changedAt: props.now.toISOString(),
          changedBy: props.changedBy,
          ttl: this.ttlFrom(props.now),
        },
      }),
    );
  }

  private ttlFrom(now: Date): number {
    return Math.floor(now.getTime() / 1000) + this.ttlDays * 24 * 60 * 60;
  }

  private async batchGetStatuses(fingerprints: Array<string>): Promise<Array<GroupStatus>> {
    const statuses: Array<GroupStatus> = [];
    let keys: Array<Record<string, unknown>> = fingerprints.map((value) => ({
      pk: `GROUP#${value}`,
      sk: "state",
    }));

    while (keys.length > 0) {
      const { Responses, UnprocessedKeys } = await this.dynamo.send(
        new BatchGetCommand({ RequestItems: { [this.tableName]: { Keys: keys } } }),
      );
      statuses.push(
        ...(Responses?.[this.tableName] ?? []).map((item) => v.parse(groupStatusSchema, item)),
      );
      keys = UnprocessedKeys?.[this.tableName]?.Keys ?? [];
    }

    return statuses;
  }
}

function firstFrame(stack: string | undefined): string {
  const lines = (stack ?? "").split("\n");
  return (
    lines.find((line) => /^\s*at\s/.test(line)) ??
    lines.find((line) => line.includes("@")) ??
    ""
  ).trim();
}
