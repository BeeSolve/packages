import { isTopicSafeId } from "@beesolve/realtime-core";
import * as v from "valibot";

export interface RealtimeAuthorizerEnv {
  readonly scope: string;
  readonly refreshSeconds: number;
  readonly maxConnectionSeconds: number;
}

export function parseAuthorizerEnv(env: Record<string, string | undefined>): RealtimeAuthorizerEnv {
  const seconds = v.pipe(v.string(), v.transform(Number), v.number(), v.integer(), v.minValue(1));
  const schema = v.object({
    BEESOLVE_REALTIME_SCOPE: v.pipe(v.string(), v.check(isTopicSafeId, "Invalid scope")),
    BEESOLVE_REALTIME_REFRESH_SECONDS: seconds,
    BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS: seconds,
  });
  const parsed = v.parse(schema, env);
  return {
    scope: parsed.BEESOLVE_REALTIME_SCOPE,
    refreshSeconds: parsed.BEESOLVE_REALTIME_REFRESH_SECONDS,
    maxConnectionSeconds: parsed.BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS,
  };
}

export interface RealtimePublisherEnv {
  readonly endpoint?: string;
  readonly scope?: string;
}

export function parsePublisherEnv(env: Record<string, string | undefined>): RealtimePublisherEnv {
  const schema = v.object({
    BEESOLVE_REALTIME_ENDPOINT: v.optional(v.pipe(v.string(), v.minLength(1))),
    BEESOLVE_REALTIME_SCOPE: v.optional(
      v.pipe(v.string(), v.check(isTopicSafeId, "Invalid scope")),
    ),
  });
  const parsed = v.parse(schema, env);
  return {
    endpoint: parsed.BEESOLVE_REALTIME_ENDPOINT,
    scope: parsed.BEESOLVE_REALTIME_SCOPE,
  };
}
