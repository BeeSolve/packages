import { SessionAuthorizer } from "@beesolve/auth-service/sessionAuthorizer";
import { toDynamoClient } from "@beesolve/dynamo-helpers";
import { asHttpV2Handler } from "@beesolve/lambda-fetch-api";
import { protectFetch } from "@beesolve/lambda-function-url-protection/runtime";
import { keptActive } from "@beesolve/lambda-keep-active/runtime";
import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import * as v from "valibot";

import { ClientErrorTable, clientErrorLimits, reportBodySchema } from "./model.ts";

const maxBodyBytes = 16 * 1024;

const envSchema = v.object({
  CLIENT_ERRORS_TABLE_NAME: v.string(),
  CLIENT_ERRORS_TTL_DAYS: v.optional(
    v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1)),
    "90",
  ),
});
const env = v.parse(envSchema, process.env);

const table = new ClientErrorTable({
  dynamo: toDynamoClient(),
  tableName: env.CLIENT_ERRORS_TABLE_NAME,
  ttlDays: env.CLIENT_ERRORS_TTL_DAYS,
});
const authorizer = new SessionAuthorizer();

export const handler: APIGatewayProxyHandlerV2 = keptActive(
  asHttpV2Handler(protectFetch(reportFetch)),
);

/** Always answers 204 with an empty body, so the endpoint reveals nothing about why a report was dropped. */
async function reportFetch(request: Request): Promise<Response> {
  try {
    await handleReport(request);
  } catch (error) {
    console.error("client-errors: report failed", error);
  }
  return new Response(null, { status: 204 });
}

async function handleReport(request: Request): Promise<void> {
  if (request.method !== "POST") return;

  const session = await authorizer.verify({ cookieHeader: request.headers.get("cookie") });
  if (session.type !== "valid") return;

  const text = await request.text();
  if (Buffer.byteLength(text) > maxBodyBytes) return;

  const parsed = v.safeParse(reportBodySchema, truncate(parseJson(text)));
  if (!parsed.success) return;

  const now = new Date();
  const { userId } = session.validSession;
  if (!(await table.consumeRate({ userId, now }))) return;

  await table.putEvent({
    report: parsed.output,
    userId,
    userAgent: (request.headers.get("user-agent") ?? "").slice(0, clientErrorLimits.userAgent),
    country: request.headers.get("cloudfront-viewer-country") ?? undefined,
    now,
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(
      `client-errors: invalid JSON body (${error instanceof Error ? error.name : "unknown"})`,
    );
  }
}

function truncate(raw: unknown): unknown {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return raw;

  const limits: Record<string, number> = clientErrorLimits;
  return Object.fromEntries(
    Object.entries(raw).map(([key, value]) => {
      const limit = Object.hasOwn(limits, key) ? limits[key] : undefined;
      return [key, typeof value === "string" && limit != null ? value.slice(0, limit) : value];
    }),
  );
}
