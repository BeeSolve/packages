import { broadcastGroup, isTopicSafeId } from "@beesolve/realtime-core";
import type { Context, PolicyDocument } from "aws-lambda";

import { parseAuthorizerEnv } from "./src/env.ts";
import { buildPolicyDocuments } from "./src/policy.ts";

const minSeconds = 300;
const maxSeconds = 86400;

export interface RealtimeAuthorizeRequest {
  readonly headers: Headers;
  readonly query: URLSearchParams;
  readonly clientId: string;
}

export type RealtimeAuthorizeResult =
  | {
      readonly type: "allow";
      readonly userId: string;
      /** Extra groups beyond the user's own group and broadcast. */
      readonly groups?: ReadonlyArray<string>;
      /** Connection is closed at the earlier of this and the max connection duration. */
      readonly expiresAt?: Date;
    }
  | { readonly type: "deny"; readonly reason: string };

export type RealtimeAuthorize = (
  request: RealtimeAuthorizeRequest,
) => Promise<RealtimeAuthorizeResult>;

/** The event IoT Core sends to a custom authorizer Lambda. */
export interface IotCustomAuthorizerEvent {
  readonly protocolData?: {
    readonly http?: {
      readonly headers?: Record<string, string>;
      readonly queryString?: string;
    };
    readonly mqtt?: {
      readonly clientId?: string;
      readonly username?: string;
      readonly password?: string;
    };
  };
  readonly protocols?: ReadonlyArray<string>;
  readonly signatureVerified?: boolean;
  readonly connectionMetadata?: { readonly id?: string };
}

/** The response IoT Core expects from a custom authorizer Lambda. */
export interface IotCustomAuthorizerResult {
  readonly isAuthenticated: boolean;
  readonly principalId: string;
  readonly policyDocuments: Array<PolicyDocument>;
  readonly disconnectAfterInSeconds: number;
  readonly refreshAfterInSeconds: number;
}

/**
 * Creates the Lambda handler for the IoT custom authorizer. `authorize` answers who the caller
 * is, which extra groups they get and until when. Policy building, id validation and timing
 * clamps are handled here.
 */
export function createRealtimeAuthorizerHandler(
  authorize: RealtimeAuthorize,
): (event: IotCustomAuthorizerEvent, context: Context) => Promise<IotCustomAuthorizerResult> {
  const env = parseAuthorizerEnv(process.env);

  return async (event, context) => {
    const refreshAfterInSeconds = clamp(env.refreshSeconds);
    const deny = (reason: string): IotCustomAuthorizerResult => {
      console.log(JSON.stringify({ msg: "realtime-authorizer-deny", reason }));
      return {
        isAuthenticated: false,
        principalId: "anonymous",
        policyDocuments: [],
        disconnectAfterInSeconds: minSeconds,
        refreshAfterInSeconds,
      };
    };

    let result: RealtimeAuthorizeResult;
    try {
      result = await authorize(toRequest(event));
    } catch (error) {
      return deny(`authorize threw: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (result.type === "deny") return deny(result.reason);

    const extraGroups = result.groups ?? [];
    const invalid = [result.userId, ...extraGroups].find((id) => !isTopicSafeId(id));
    if (invalid != null) return deny("invalid userId or group id");

    const groups = [...new Set([result.userId, broadcastGroup, ...extraGroups])];
    const policyDocuments = buildPolicyDocuments({
      scope: env.scope,
      region: process.env.AWS_REGION ?? context.invokedFunctionArn.split(":")[3] ?? "*",
      account: context.invokedFunctionArn.split(":")[4] ?? "*",
      groups,
    });
    if (policyDocuments == null) return deny("too many groups");

    return {
      isAuthenticated: true,
      principalId: toPrincipalId(result.userId),
      policyDocuments,
      disconnectAfterInSeconds: clamp(
        Math.min(
          env.maxConnectionSeconds,
          result.expiresAt == null
            ? Number.POSITIVE_INFINITY
            : Math.floor((result.expiresAt.getTime() - Date.now()) / 1000),
        ),
      ),
      refreshAfterInSeconds,
    };
  };
}

function toRequest(event: IotCustomAuthorizerEvent): RealtimeAuthorizeRequest {
  const http = event.protocolData?.http;
  return {
    headers: new Headers(http?.headers ?? {}),
    query: new URLSearchParams(http?.queryString ?? ""),
    clientId: event.protocolData?.mqtt?.clientId ?? "",
  };
}

function clamp(seconds: number): number {
  return Math.min(maxSeconds, Math.max(minSeconds, Math.floor(seconds)));
}

function toPrincipalId(userId: string): string {
  const stripped = userId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 128);
  return stripped === "" ? "anonymous" : stripped;
}
