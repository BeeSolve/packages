import { randomBytes } from "node:crypto";

import { EventBridge } from "@aws-sdk/client-eventbridge";
import { asNull, assertUnreachable, decodeFromStringifiable } from "@beesolve/helpers";
import { keptActive } from "@beesolve/lambda-keep-active/runtime";
import * as v from "valibot";

import { Accounts, type PasskeySummary, toPasskeySummary } from "./src/account.ts";
import { parseSid } from "./src/cookie.ts";
import { Devices } from "./src/devices.ts";
import { toDynamoClient } from "./src/dynamo.ts";
import { BadRequestError } from "./src/errors.ts";
import { Events } from "./src/events.ts";
import { type UserSession, Sessions } from "./src/session.ts";

const envSchema = v.object({
  SESSIONS_TABLE_NAME: v.string(),
  SESSIONS_USER_ID_INDEX_NAME: v.string(),
  HASH_SESSION_IDS: v.optional(
    v.pipe(
      v.string(),
      v.transform((value) => value === "true"),
    ),
    "false",
  ),
  ACCOUNTS_TABLE_NAME: v.string(),
  ACCOUNTS_REVERSE_INDEX_NAME: v.string(),
  DEVICES_TABLE_NAME: v.string(),
  EVENT_BUS_ARN: v.string(),
  EVENT_SOURCE: v.string(),
});
const env = v.parse(envSchema, process.env);

const dynamo = toDynamoClient();
const sessions = new Sessions({
  dynamo,
  tableName: env.SESSIONS_TABLE_NAME,
  userIdIndexName: env.SESSIONS_USER_ID_INDEX_NAME,
  hashIds: env.HASH_SESSION_IDS,
});
const accounts = new Accounts({
  dynamo,
  tableName: env.ACCOUNTS_TABLE_NAME,
  reverseIndexName: env.ACCOUNTS_REVERSE_INDEX_NAME,
});
const events = new Events({
  client: new EventBridge(),
  eventBusArn: env.EVENT_BUS_ARN,
  eventSource: env.EVENT_SOURCE,
});

const newEmailAccountSchema = v.object({
  accountId: v.optional(v.string()),
  emailAddress: v.pipe(v.string(), v.email()),
});

const accountIdByEmailSchema = v.object({
  emailAddress: v.pipe(v.string(), v.email()),
});

const sessionListSchema = v.object({
  accountId: v.string(),
});

const deviceListSchema = v.object({
  accountId: v.string(),
});

const passkeyListSchema = v.object({
  accountId: v.string(),
});

const passkeyDeleteSchema = v.object({
  accountId: v.string(),
  credentialId: v.string(),
});

const sessionDeleteSchema = v.object({
  accountId: v.string(),
  sessionId: v.string(),
});

const deleteAllSessionsSchema = v.object({
  accountId: v.string(),
  exceptSessionId: v.optional(v.string()),
});

const impersonateSchema = v.object({
  targetUserId: v.string(),
  cookieHeader: v.string(),
});

type NewEmailAccountCommand = {
  readonly type: "newEmailAccount";
  readonly request: v.InferInput<typeof newEmailAccountSchema>;
  readonly response: {
    readonly id: string;
  };
};

type AccountIdByEmailRequest = {
  readonly type: "accountIdByEmail";
  readonly request: v.InferInput<typeof accountIdByEmailSchema>;
  readonly response: { readonly id: string } | null;
};

type SessionListRequest = {
  readonly type: "sessionList";
  readonly request: v.InferInput<typeof sessionListSchema>;
  readonly response: Array<UserSession>;
};

type DeviceListRequest = {
  readonly type: "deviceList";
  readonly request: v.InferInput<typeof deviceListSchema>;
  /** `firstSeenAt` is an ISO date, `null` when the account has no marker row. `deviceIds` are device hashes. */
  readonly response: { readonly firstSeenAt: string | null; readonly deviceIds: Array<string> };
};

type PasskeyListRequest = {
  readonly type: "passkeyList";
  readonly request: v.InferInput<typeof passkeyListSchema>;
  /** Public metadata only. The public key, counter and algorithm are never returned. */
  readonly response: Array<PasskeySummary>;
};

type PasskeyDeleteRequest = {
  readonly type: "passkeyDelete";
  readonly request: v.InferInput<typeof passkeyDeleteSchema>;
  readonly response: undefined;
};

type SessionDeleteRequest = {
  readonly type: "sessionDelete";
  readonly request: v.InferInput<typeof sessionDeleteSchema>;
  /** `sessionId` is the `id` returned by `sessionList`. Throws `NotFoundError` when the account has no such session. */
  readonly response: undefined;
};

type DeleteAllSessionsRequest = {
  readonly type: "deleteAllSessions";
  readonly request: v.InferInput<typeof deleteAllSessionsSchema>;
  readonly response: undefined;
};

type ImpersonateCommand = {
  readonly type: "impersonate";
  readonly request: v.InferInput<typeof impersonateSchema>;
  readonly response: undefined;
};

export type Commands =
  | NewEmailAccountCommand
  | AccountIdByEmailRequest
  | SessionListRequest
  | SessionDeleteRequest
  | DeviceListRequest
  | PasskeyListRequest
  | PasskeyDeleteRequest
  | DeleteAllSessionsRequest
  | ImpersonateCommand;

type Command = {
  readonly type: string;
  readonly request: unknown;
  readonly response: unknown;
};

type ToRequest<C extends Command> = C extends unknown
  ? { type: C["type"]; request: C["request"] }
  : never;

type HandlerEvent = ToRequest<
  | NewEmailAccountCommand
  | AccountIdByEmailRequest
  | SessionListRequest
  | SessionDeleteRequest
  | DeviceListRequest
  | PasskeyListRequest
  | PasskeyDeleteRequest
  | DeleteAllSessionsRequest
  | ImpersonateCommand
>;

export type RequestByType<T extends Commands["type"]> = T extends Commands["type"]
  ? Extract<Commands, { type: T }>["request"]
  : never;

export type ResponseByType<T extends Commands["type"]> = T extends Commands["type"]
  ? Extract<Commands, { type: T }>["response"]
  : never;

export type Types<T extends Commands> = T extends unknown ? T["type"] : never;

export const handler = keptActive(async (event: HandlerEvent) => {
  const { type, request } = decodeFromStringifiable<HandlerEvent>(event);

  if (type === "newEmailAccount") {
    const parsed = v.parse(newEmailAccountSchema, request);
    const accountId = parsed.accountId ?? randomBytes(32).toString("base64url");

    const { id } = await accounts.createNew({
      id: accountId,
      type: "email",
      username: parsed.emailAddress,
    });

    return { id };
  }

  if (type === "accountIdByEmail") {
    const parsed = v.parse(accountIdByEmailSchema, request);
    const account = await accounts.getOne({ username: parsed.emailAddress }).catch(asNull);
    if (account == null) return null;

    return { id: account.id };
  }

  if (type === "sessionList") {
    const parsed = v.parse(sessionListSchema, request);
    const now = Date.now();
    const sessionsList = await sessions.listMany(parsed.accountId);

    return sessionsList
      .filter(({ expiresAt }) => Date.parse(expiresAt) > now)
      .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
      .map(({ data, expiresAt, id, startedAt, updatedAt }) => ({
        id,
        data,
        expiresAt,
        startedAt,
        updatedAt,
      }));
  }

  if (type === "sessionDelete") {
    const parsed = v.parse(sessionDeleteSchema, request);
    await sessions.deleteOneForUser({ userId: parsed.accountId, sessionId: parsed.sessionId });
    return;
  }

  if (type === "deviceList") {
    const parsed = v.parse(deviceListSchema, request);

    return Devices.list({
      dynamo,
      tableName: env.DEVICES_TABLE_NAME,
      accountId: parsed.accountId,
    });
  }

  if (type === "passkeyList") {
    const parsed = v.parse(passkeyListSchema, request);
    const passkeys = await accounts.getPasskeysByUserId(parsed.accountId);

    return passkeys
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((passkey) => toPasskeySummary(passkey));
  }

  if (type === "passkeyDelete") {
    const parsed = v.parse(passkeyDeleteSchema, request);
    await accounts.deletePasskey({ userId: parsed.accountId, credentialId: parsed.credentialId });
    return;
  }

  if (type === "deleteAllSessions") {
    const parsed = v.parse(deleteAllSessionsSchema, request);
    await sessions.deleteAllForUser({
      userId: parsed.accountId,
      exceptSessionId: parsed.exceptSessionId,
    });
    return;
  }

  if (type === "impersonate") {
    const parsed = v.parse(impersonateSchema, request);

    const sid = parseSid(parsed.cookieHeader);
    if (sid == null) throw new BadRequestError(`Missing session cookie.`);

    const session = await sessions.getOne(sid);
    if (Date.now() > Date.parse(session.expiresAt))
      throw new BadRequestError(`Session has expired.`);
    if (session.impersonatedId != null)
      throw new BadRequestError(`Session is already impersonating.`);

    await sessions.impersonate({ id: sid, impersonatedId: parsed.targetUserId });

    await events.putEvents({
      type: "ImpersonationStarted",
      detail: {
        currentUserId: session.userId,
        targetUserId: parsed.targetUserId,
        startedAt: new Date().toISOString(),
      },
    });

    return;
  }

  assertUnreachable(type);
});
