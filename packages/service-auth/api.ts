import { randomUUID } from "node:crypto";

import { EventBridge } from "@aws-sdk/client-eventbridge";
import {
  ExpiredTokenError,
  TokenAlreadyUsedUpError,
  TokenInvalidError,
  TokenThrottledError,
} from "@beesolve/action-tokens/model";
import { ActionTokensClient } from "@beesolve/action-tokens/sdk";
import { asHttpV2Handler } from "@beesolve/lambda-fetch-api";
import { keptActive } from "@beesolve/lambda-keep-active/runtime";
import * as v from "valibot";

import { Accounts } from "./src/account.ts";
import { verify } from "./src/authorize.ts";
import { parseDataTokenCookie } from "./src/cookie.ts";
import { Devices } from "./src/devices.ts";
import { toDynamoClient } from "./src/dynamo.ts";
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from "./src/errors.ts";
import { Events } from "./src/events.ts";
import { endImpersonation } from "./src/handlers/endImpersonation.ts";
import { passkeyAuthComplete } from "./src/handlers/passkeyAuthComplete.ts";
import { passkeyAuthOptions } from "./src/handlers/passkeyAuthOptions.ts";
import { passkeyRegisterComplete } from "./src/handlers/passkeyRegisterComplete.ts";
import { passkeyRegisterOptions } from "./src/handlers/passkeyRegisterOptions.ts";
import { resendCode } from "./src/handlers/resendCode.ts";
import { signInComplete } from "./src/handlers/signInComplete.ts";
import { signInRequest } from "./src/handlers/signInRequest.ts";
import { signOut } from "./src/handlers/signOut.ts";
import { getBody } from "./src/request.ts";
import { Sessions } from "./src/session.ts";
import { tasks } from "./tasks.ts";

const envSchema = v.object({
  STAGE: v.string(),
  SESSIONS_TABLE_NAME: v.string(),
  SESSIONS_USER_ID_INDEX_NAME: v.string(),
  ACCOUNTS_TABLE_NAME: v.string(),
  ACCOUNTS_REVERSE_INDEX_NAME: v.string(),
  DEVICES_TABLE_NAME: v.string(),
  EVENT_BUS_ARN: v.string(),
  BASE_URI: v.string(),
  ALLOW_SIGN_UP: v.pipe(
    v.string(),
    v.transform((value) => value === "true"),
  ),
  EVENT_SOURCE: v.string(),
  DATA_TOKEN: v.optional(
    v.pipe(
      v.string(),
      v.transform((value) => value === "true"),
    ),
    "false",
  ),
  SESSION_MAX_AGE: v.optional(
    v.pipe(v.string(), v.transform(Number)),
    "2592000", // 30 days
  ),
  OTP_EXPIRY: v.optional(
    v.pipe(v.string(), v.transform(Number)),
    "600", // 10 minutes
  ),
  RESEND_COOLDOWN: v.optional(
    v.pipe(v.string(), v.transform(Number)),
    "60", // 1 minute
  ),
  DRAIN_ON_RESEND: v.optional(
    v.pipe(
      v.string(),
      v.transform((value) => value === "true"),
    ),
    "true",
  ),
  DEVICE_MAX_AGE: v.optional(
    v.pipe(v.string(), v.transform(Number)),
    "31536000", // 365 days
  ),
  HASH_SESSION_IDS: v.optional(
    v.pipe(
      v.string(),
      v.transform((value) => value === "true"),
    ),
    "false",
  ),
  ALLOWED_ORIGINS: v.optional(
    v.pipe(
      v.string(),
      v.transform((value) => value.split(",")),
    ),
  ),
  RP_ID: v.optional(v.string()),
  RP_NAME: v.optional(v.string(), "Auth"),
});
const env = v.parse(envSchema, process.env);

const dynamo = toDynamoClient();
const sessions = new Sessions({
  dynamo,
  tableName: env.SESSIONS_TABLE_NAME,
  userIdIndexName: env.SESSIONS_USER_ID_INDEX_NAME,
  defaultMaxAge: env.SESSION_MAX_AGE,
  hashIds: env.HASH_SESSION_IDS,
});
const accounts = new Accounts({
  dynamo,
  tableName: env.ACCOUNTS_TABLE_NAME,
  reverseIndexName: env.ACCOUNTS_REVERSE_INDEX_NAME,
});
const actionTokens = new ActionTokensClient();
const events = new Events({
  client: new EventBridge(),
  eventBusArn: env.EVENT_BUS_ARN,
  eventSource: env.EVENT_SOURCE,
});
const devices = new Devices({
  dynamo,
  tableName: env.DEVICES_TABLE_NAME,
  events,
  maxAge: env.DEVICE_MAX_AGE,
});

const cookiesToStrip = new Set(["__Host-SID", "__Host-DataToken"]);
const stagePrefixPattern = new RegExp(`^/${env.STAGE}`);

const errorResponseMap = new Map<Function, { readonly status: number; readonly type: string }>([
  [NotFoundError, { status: 404, type: "notFound" }],
  [ForbiddenError, { status: 403, type: "forbidden" }],
  [UnauthorizedError, { status: 401, type: "unauthorized" }],
  [BadRequestError, { status: 400, type: "badRequest" }],
  [TokenThrottledError, { status: 429, type: "throttled" }],
  [TokenInvalidError, { status: 403, type: "forbidden" }],
  [ExpiredTokenError, { status: 403, type: "forbidden" }],
  [TokenAlreadyUsedUpError, { status: 403, type: "forbidden" }],
]);

const fetch = async (request: Request): Promise<Response> => {
  const awsRequestId = request.headers.get("x-amzn-requestid") ?? `gen-${randomUUID()}`;

  console.time(awsRequestId);
  try {
    if (request.method.toLowerCase() !== "post") {
      throw new BadRequestError("Invalid HTTP method.");
    }
    const origin = request.headers.get("origin");
    if (env.ALLOWED_ORIGINS != null && origin != null && !env.ALLOWED_ORIGINS.includes(origin)) {
      throw new ForbiddenError("Origin not allowed.");
    }
    if (request.body == null) {
      throw new BadRequestError("Body must be present.");
    }

    const path = new URL(request.url).pathname.replace(stagePrefixPattern, "");
    const requestBody = () => getBody(request);

    if (path === "/auth/signInRequest") {
      const { cookies, acceptLanguage, requestOrigin } = parseHeaders(request);

      return await signInRequest({
        actionTokens,
        events,
        accounts,
        baseUri: env.BASE_URI,
        requestBody,
        cookies,
        acceptLanguage,
        requestOrigin,
        otpExpirySeconds: env.OTP_EXPIRY,
        resendCooldownSeconds: env.RESEND_COOLDOWN,
        allowSignUp: env.ALLOW_SIGN_UP,
      });
    }

    if (path === "/auth/resendCode") {
      const { cookies, acceptLanguage, requestOrigin } = parseHeaders(request);

      return await resendCode({
        actionTokens,
        events,
        requestBody,
        otpExpirySeconds: env.OTP_EXPIRY,
        resendCooldownSeconds: env.RESEND_COOLDOWN,
        drainOnResend: env.DRAIN_ON_RESEND,
        baseUri: env.BASE_URI,
        cookies,
        acceptLanguage,
        requestOrigin,
      });
    }

    if (path === "/auth/signInComplete") {
      const dataToken = env.DATA_TOKEN
        ? parseDataTokenCookie(request.headers.get("cookie"))
        : undefined;

      return await signInComplete({
        actionTokens,
        accounts,
        sessions,
        events,
        devices,
        headers: request.headers,
        requestBody,
        allowSignUp: env.ALLOW_SIGN_UP,
        dataToken: dataToken ?? undefined,
      });
    }

    if (path === "/auth/signOut") {
      return await signOut({
        sessions,
        events,
        requestBody,
        headers: request.headers,
        retrySessionDelete: (sid) => void tasks.deleteSession(sid),
      });
    }

    if (path === "/auth/endImpersonation") {
      return await endImpersonation({
        sessions,
        events,
        requestBody,
        headers: request.headers,
      });
    }

    if (path === "/auth/passkey/registerOptions") {
      if (env.RP_ID == null) throw new NotFoundError(`Path not found. ${path}`);
      const userId = await resolveSessionUserId(request);

      return await passkeyRegisterOptions({
        actionTokens,
        accounts,
        requestBody,
        userId,
        rpId: env.RP_ID,
        rpName: env.RP_NAME,
        baseUri: env.BASE_URI,
      });
    }

    if (path === "/auth/passkey/registerComplete") {
      if (env.RP_ID == null) throw new NotFoundError(`Path not found. ${path}`);
      const userId = await resolveSessionUserId(request);

      return await passkeyRegisterComplete({
        actionTokens,
        accounts,
        events,
        requestBody,
        userId,
        rpId: env.RP_ID,
        baseUri: env.BASE_URI,
      });
    }

    if (path === "/auth/passkey/authOptions") {
      if (env.RP_ID == null) throw new NotFoundError(`Path not found. ${path}`);

      return await passkeyAuthOptions({
        actionTokens,
        accounts,
        requestBody,
        rpId: env.RP_ID,
      });
    }

    if (path === "/auth/passkey/authComplete") {
      if (env.RP_ID == null) throw new NotFoundError(`Path not found. ${path}`);

      return await passkeyAuthComplete({
        actionTokens,
        accounts,
        sessions,
        events,
        devices,
        requestBody,
        headers: request.headers,
        rpId: env.RP_ID,
        baseUri: env.BASE_URI,
      });
    }

    throw new NotFoundError(`Path not found. ${path}`);
  } catch (error) {
    if (error instanceof Error) {
      const meta = errorResponseMap.get(error.constructor);
      if (meta != null) {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (error instanceof TokenThrottledError && error.retryAfterSeconds != null) {
          headers["Retry-After"] = String(error.retryAfterSeconds);
        }
        return new Response(JSON.stringify({ message: error.message, type: meta.type }), {
          status: meta.status,
          headers,
        });
      }
    }

    console.error(error);

    return new Response(JSON.stringify({ message: "Unexpected error.", type: "unexpected" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  } finally {
    console.timeEnd(awsRequestId);
  }
};

function parseHeaders(request: Request) {
  const cookieHeader = request.headers.get("cookie") ?? "";
  const cookies = Object.fromEntries(
    cookieHeader
      .split(";")
      .map((c) => c.trim().split("="))
      .filter(([key]) => key && !cookiesToStrip.has(key.trim()))
      .map(([key, ...rest]) => [key?.trim(), rest.join("=")]),
  );
  const acceptLanguage = request.headers.get("accept-language");
  const requestOrigin = request.headers.get("origin");

  return { cookies, acceptLanguage, requestOrigin };
}

async function resolveSessionUserId(request: Request): Promise<string> {
  const result = await verify({ sessions, cookieHeader: request.headers.get("cookie") });
  if (result.type !== "valid") throw new UnauthorizedError("Not authenticated.");
  const { validSession } = result;
  return validSession.impersonating ? validSession.impersonatedBy : validSession.userId;
}

export const handler = keptActive(asHttpV2Handler(fetch));

export default {
  fetch,
};
