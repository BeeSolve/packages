import { createHash, randomBytes } from "node:crypto";

import {
  ConditionalCheckFailedException,
  TransactionCanceledException,
} from "@aws-sdk/client-dynamodb";
import {
  BatchGetCommand,
  BatchWriteCommand,
  DeleteCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { splitArrayToChunks } from "@beesolve/helpers";
import * as v from "valibot";

import { BadRequestError, NotFoundError } from "./errors.ts";
import { printError } from "./util.ts";

const stringBoolean = v.pipe(
  v.string(),
  v.transform((value) => {
    if (value === "true") return true;
    if (value === "false") return false;
    return undefined;
  }),
  v.optional(v.boolean()),
);

const dataSchema = v.partial(
  v.object({
    userAgent: v.string(),
    city: v.string(),
    country: v.string(),
    countryName: v.string(),
    region: v.string(),
    regionName: v.string(),
    longitude: v.number(),
    latitude: v.number(),
    postalCode: v.string(),
    timeZone: v.string(),
    androidViewer: v.boolean(),
    desktopViewer: v.boolean(),
    iosViewer: v.boolean(),
    mobileViewer: v.boolean(),
    smartTvViewer: v.boolean(),
    tabletViewer: v.boolean(),
  }),
);

const authorizerSchema = v.object({
  id: v.string(),
  sessionId: v.string(),
  userId: v.string(),
  impersonatedId: v.optional(v.string()),
  startedAt: v.pipe(v.string(), v.isoTimestamp()),
  createdAt: v.pipe(v.string(), v.isoTimestamp()),
  expiresAt: v.pipe(
    v.number(),
    v.transform((value) => new Date(value * 1000).toISOString()),
    v.isoTimestamp(),
  ),
  data: v.optional(dataSchema),
});
export type Session = v.InferOutput<typeof authorizerSchema>;

const schema = v.object({
  ...authorizerSchema.entries,
  data: dataSchema,
  updatedAt: v.pipe(v.string(), v.isoTimestamp()),
});
type NewSession = v.InferInput<typeof schema>;
export type UserSession = v.InferOutput<typeof schema>;

export class Sessions {
  constructor(
    private readonly props: {
      readonly dynamo: Pick<DynamoDBDocumentClient, "send">;
      readonly tableName: string;
      readonly userIdIndexName: string;
      /** Session lifetime in seconds. @default 2_592_000 (30 days) */
      readonly defaultMaxAge?: number;
      /** Rotation grace window in milliseconds — sessions younger than this are not rotated. @default 15_000 (15 s) */
      readonly refreshDrift?: number;
      /** Minimum time between session rotations in milliseconds. @default 3_600_000 (1 hour) */
      readonly refreshInterval?: number;
      /**
       * Store `sha256(sessionId)` (base64url) as the table key instead of the raw id. The cookie keeps
       * the raw id. Must be the same for every component sharing the table, and sessions created
       * before enabling it stop resolving. `listMany` then returns hashed ids.
       * @default false
       */
      readonly hashIds?: boolean;
    },
  ) {}

  private readonly storedId = (id: string): string =>
    this.props.hashIds === true ? createHash("sha256").update(id).digest("base64url") : id;

  readonly getOne = async (id: string): Promise<Session> => {
    const { Item: item } = await this.props.dynamo.send(
      new GetCommand({
        TableName: this.props.tableName,
        Key: { id: this.storedId(id) },
        ProjectionExpression: [
          "id",
          "expiresAt",
          "userId",
          "sessionId",
          "impersonatedId",
          "startedAt",
          "createdAt",
          "#data",
        ].join(),
        ExpressionAttributeNames: { "#data": "data" },
      }),
    );

    if (item == null) throw new NotFoundError(`Session does not exist.`);

    return { ...this.parseOne(item), id };
  };

  readonly listMany = async (userId: string) => {
    const keys = await this.fetchMany(userId);
    if (keys.length === 0) return [];

    const { Responses } = await this.props.dynamo.send(
      new BatchGetCommand({
        RequestItems: {
          [this.props.tableName]: {
            Keys: keys.map(({ id }) => ({ id })),
          },
        },
      }),
    );

    const items = Responses?.[this.props.tableName] ?? [];
    const now = Date.now();
    const active = items
      .map((item) => this.parseOneFull(item))
      .filter((session) => Date.parse(session.expiresAt) > now);

    return latestPerSessionId(active);
  };

  private readonly fetchMany = async (userId: string) => {
    const { Items: items = [] } = await this.props.dynamo.send(
      new QueryCommand({
        TableName: this.props.tableName,
        IndexName: this.props.userIdIndexName,
        KeyConditionExpression: "#userId = :userId",
        ExpressionAttributeNames: {
          "#userId": "userId",
        },
        ExpressionAttributeValues: {
          ":userId": userId,
        },
      }),
    );

    return v.parse(v.array(v.object({ id: v.string(), userId: v.string() })), items);
  };

  readonly createOne = async (props: {
    readonly userId: string;
    readonly maxAge?: number;
    readonly data: NewSession["data"];
  }) => {
    const { model, item, maxAge } = this.toNewSession({
      ...props,
      sessionId: undefined,
      startedAt: undefined,
    });

    await this.props.dynamo.send(
      new PutCommand({
        TableName: this.props.tableName,
        Item: item,
      }),
    );

    return { ...model, maxAge };
  };

  /**
   * Creates new session while invalidating the current session defined by `sessionId`.
   * The new session will expire at `maxAge`.
   *
   * Returns new `Session`.
   */
  readonly refresh = async (props: {
    session: Session;
    data: NewSession["data"];
    maxAge?: number;
  }) => {
    try {
      const start = new Date();
      const drift = this.props.refreshDrift ?? 15_000;
      const interval = this.props.refreshInterval ?? 3_600_000;

      const age = start.getTime() - Date.parse(props.session.createdAt);

      if (age < drift) {
        // Session record is very young — skip rotation and return the existing session.
        // maxAge is capped to the remaining session lifetime so the cookie
        // expiry stays in sync. This cannot go negative in practice: the caller
        // (authorizer) guards against expired sessions before calling refresh,
        // and a session younger than `drift` (15 s) always has substantial time
        // remaining given the 30-day default TTL.
        return {
          newSession: props.session,
          maxAge: this.remainingMaxAge(props, start),
        };
      }

      if (age < interval) {
        // Not time to rotate yet — session is still within the refresh interval.
        // Return existing session with recalculated cookie expiry.
        return {
          newSession: props.session,
          maxAge: this.remainingMaxAge(props, start),
        };
      }

      const { item, model, maxAge } = this.toNewSession({
        sessionId: props.session.sessionId,
        userId: props.session.userId,
        startedAt: props.session.startedAt,
        impersonatedId: props.session.impersonatedId,
        data: hasSessionData(props.data) ? props.data : (props.session.data ?? {}),
      });

      const date = new Date(start);
      date.setUTCMilliseconds(
        date.getUTCMilliseconds() +
          Math.min(drift * 2, Date.parse(props.session.expiresAt) - start.getTime()),
      );
      const expiresAt = Math.round(date.getTime() / 1000);

      await this.props.dynamo.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.props.tableName,
                Key: {
                  id: this.storedId(props.session.id),
                },
                UpdateExpression: `SET #expiresAt = :expiresAt, #updatedAt = :updatedAt`,
                ConditionExpression: `#id = :id`,
                ExpressionAttributeNames: {
                  "#id": "id",
                  "#expiresAt": "expiresAt",
                  "#updatedAt": "updatedAt",
                },
                ExpressionAttributeValues: {
                  ":id": this.storedId(props.session.id),
                  ":expiresAt": expiresAt,
                  ":updatedAt": start.toISOString(),
                },
              },
            },
            {
              Put: {
                TableName: this.props.tableName,
                Item: item,
              },
            },
          ],
        }),
      );

      return { newSession: model, maxAge };
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException)
        throw new NotFoundError(`Cannot refresh session - session does not exist.`);

      if (error instanceof TransactionCanceledException)
        throw new BadRequestError(`Cannot refresh session - transaction failed.`);

      if (error instanceof BadRequestError) throw error;

      printError(error);

      throw new BadRequestError(`Unexpected error while refreshing session.`);
    }
  };

  private readonly remainingMaxAge = (
    props: { session: Session; maxAge?: number },
    start: Date,
  ): number => {
    return Math.min(
      props.maxAge ?? this.props.defaultMaxAge ?? 2_592_000,
      Math.round((Date.parse(props.session.expiresAt) - start.getTime()) / 1000),
    );
  };

  readonly impersonate = async (props: {
    readonly id: string;
    readonly impersonatedId: string;
  }): Promise<void> => {
    try {
      await this.props.dynamo.send(
        new UpdateCommand({
          TableName: this.props.tableName,
          Key: { id: this.storedId(props.id) },
          UpdateExpression: "SET #impersonatedId = :impersonatedId, #updatedAt = :updatedAt",
          ConditionExpression: "attribute_exists(id) AND attribute_not_exists(#impersonatedId)",
          ExpressionAttributeNames: {
            "#impersonatedId": "impersonatedId",
            "#updatedAt": "updatedAt",
          },
          ExpressionAttributeValues: {
            ":impersonatedId": props.impersonatedId,
            ":updatedAt": new Date().toISOString(),
          },
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException)
        throw new BadRequestError(`Session does not exist or is already impersonating.`);

      throw error;
    }
  };

  readonly stopImpersonating = async (id: string): Promise<void> => {
    try {
      await this.props.dynamo.send(
        new UpdateCommand({
          TableName: this.props.tableName,
          Key: { id: this.storedId(id) },
          UpdateExpression: "REMOVE #impersonatedId SET #updatedAt = :updatedAt",
          ConditionExpression: "attribute_exists(id) AND attribute_exists(#impersonatedId)",
          ExpressionAttributeNames: {
            "#impersonatedId": "impersonatedId",
            "#updatedAt": "updatedAt",
          },
          ExpressionAttributeValues: {
            ":updatedAt": new Date().toISOString(),
          },
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException)
        throw new BadRequestError(`Session does not exist or is not impersonating.`);

      throw error;
    }
  };

  readonly delete = async (id: string) => {
    await this.props.dynamo.send(
      new DeleteCommand({
        TableName: this.props.tableName,
        Key: { id: this.storedId(id) },
      }),
    );
  };

  /** `sessionId` is the `id` returned by `listMany`, which is already the stored key. */
  readonly deleteOneForUser = async (props: { userId: string; sessionId: string }) => {
    await this.props.dynamo
      .send(
        new DeleteCommand({
          TableName: this.props.tableName,
          Key: { id: props.sessionId },
          ConditionExpression: "#userId = :userId",
          ExpressionAttributeNames: { "#userId": "userId" },
          ExpressionAttributeValues: { ":userId": props.userId },
        }),
      )
      .catch((error) => {
        if (error instanceof ConditionalCheckFailedException)
          throw new NotFoundError(`Session does not exist.`);

        throw error;
      });
  };

  readonly deleteAllForUser = async (props: { userId: string; exceptSessionId?: string }) => {
    const keys = await this.fetchMany(props.userId);
    const exceptId = props.exceptSessionId;
    const toDelete =
      exceptId != null
        ? keys.filter(({ id }) => id !== exceptId && id !== this.storedId(exceptId))
        : keys;

    if (toDelete.length === 0) return;

    for (const chunk of splitArrayToChunks(toDelete, 25)) {
      await this.props.dynamo.send(
        new BatchWriteCommand({
          RequestItems: {
            [this.props.tableName]: chunk.map(({ id }) => ({
              DeleteRequest: { Key: { id } },
            })),
          },
        }),
      );
    }
  };

  private readonly toNewSession = (props: {
    readonly userId: string;
    readonly sessionId: undefined | string;
    readonly startedAt: undefined | string;
    readonly data: NewSession["data"];
    readonly maxAge?: number;
    readonly impersonatedId?: string;
  }) => {
    const maxAge = props.maxAge ?? this.props.defaultMaxAge ?? 2_592_000;

    const createdAt = new Date().toISOString();
    const expiresAt = new Date();
    expiresAt.setUTCSeconds(expiresAt.getUTCSeconds() + maxAge);

    const id = randomBytes(32).toString("base64url");
    const item: NewSession = {
      id: this.storedId(id),
      sessionId: props.sessionId ?? randomBytes(32).toString("base64url"),
      expiresAt: Math.round(expiresAt.getTime() / 1000),
      userId: props.userId,
      impersonatedId: props.impersonatedId,
      data: props.data,
      createdAt,
      updatedAt: createdAt,
      startedAt: props.startedAt ?? createdAt,
    };
    const model = this.parseOneFull({ ...item, id });

    return { item, model, maxAge };
  };

  private readonly parseOne = (item: unknown) => {
    const result = v.safeParse(authorizerSchema, item);
    if (!result.success) {
      console.error(v.flatten(result.issues));
      throw new BadRequestError("Malformed session.");
    }

    return result.output;
  };

  private readonly parseOneFull = (item: unknown) => {
    const result = v.safeParse(schema, item);
    if (!result.success) {
      console.error(v.flatten(result.issues));
      throw new BadRequestError(
        "Unexpected error occurred while creating session. Session has not been created.",
      );
    }

    return result.output;
  };

  static readonly dataFromCloudFrontHeaders = (
    headers: Partial<Record<string, string>>,
  ): NewSession["data"] => {
    const data = {
      androidViewer:
        headers["CloudFront-Is-Android-Viewer"] ?? headers["cloudfront-is-android-viewer"],
      city: headers["CloudFront-Viewer-City"] ?? headers["cloudfront-viewer-city"],
      country: headers["CloudFront-Viewer-Country"] ?? headers["cloudfront-viewer-country"],
      countryName:
        headers["CloudFront-Viewer-Country-Name"] ?? headers["cloudfront-viewer-country-name"],
      desktopViewer:
        headers["CloudFront-Is-Desktop-Viewer"] ?? headers["cloudfront-is-desktop-viewer"],
      iosViewer: headers["CloudFront-Is-IOS-Viewer"] ?? headers["cloudfront-is-ios-viewer"],
      latitude: headers["CloudFront-Viewer-Latitude"] ?? headers["cloudfront-viewer-latitude"],
      longitude: headers["CloudFront-Viewer-Longitude"] ?? headers["cloudfront-viewer-longitude"],
      mobileViewer:
        headers["CloudFront-Is-Mobile-Viewer"] ?? headers["cloudfront-is-mobile-viewer"],
      postalCode:
        headers["CloudFront-Viewer-Postal-Code"] ?? headers["cloudfront-viewer-postal-code"],
      region:
        headers["CloudFront-Viewer-Country-Region"] ?? headers["cloudfront-viewer-country-region"],
      regionName:
        headers["CloudFront-Viewer-Country-Region-Name"] ??
        headers["cloudfront-viewer-country-region-name"],
      smartTvViewer:
        headers["CloudFront-Is-SmartTV-Viewer"] ?? headers["cloudfront-is-smarttv-viewer"],
      tabletViewer:
        headers["CloudFront-Is-Tablet-Viewer"] ?? headers["cloudfront-is-tablet-viewer"],
      timeZone: headers["CloudFront-Viewer-Time-Zone"] ?? headers["cloudfront-viewer-time-zone"],
      userAgent: headers["User-Agent"] ?? headers["user-agent"],
    };

    const result = v.safeParse(
      v.partial(
        v.object({
          userAgent: v.string(),
          city: v.string(),
          country: v.string(),
          countryName: v.string(),
          region: v.string(),
          regionName: v.string(),
          longitude: v.pipe(
            v.string(),
            v.transform((value) => Number(value)),
            v.number(),
          ),
          latitude: v.pipe(
            v.string(),
            v.transform((value) => Number(value)),
            v.number(),
          ),
          postalCode: v.string(),
          timeZone: v.string(),
          androidViewer: stringBoolean,
          desktopViewer: stringBoolean,
          iosViewer: stringBoolean,
          mobileViewer: stringBoolean,
          smartTvViewer: stringBoolean,
          tabletViewer: stringBoolean,
        }),
      ),
      data,
    );

    if (!result.success) {
      const issues = v.flatten(result.issues);

      const errorKeys = Object.keys(issues.nested ?? {});
      return Object.fromEntries(
        Object.entries(
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          result.output as Record<string, unknown>,
        ).filter(([key]) => !errorKeys.includes(key)),
      );
    }

    return result.output;
  };
}

function hasSessionData(data: NewSession["data"]): boolean {
  return Object.values(data).some((value) => value != null);
}

/** Rotation leaves the replaced record valid for a short drain window; list only its successor. */
function latestPerSessionId(sessions: Array<UserSession>): Array<UserSession> {
  const latest: Record<string, UserSession> = {};
  for (const session of sessions) {
    const current = latest[session.sessionId];
    if (current == null || session.createdAt > current.createdAt) {
      latest[session.sessionId] = session;
    }
  }

  return Object.values(latest);
}
