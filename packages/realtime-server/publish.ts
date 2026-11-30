import { IoTDataPlaneClient, PublishCommand } from "@aws-sdk/client-iot-data-plane";
import type { Channel } from "@beesolve/realtime-core";
import { broadcastGroup, isTopicSafeId, parsePayload, toTopic } from "@beesolve/realtime-core";
import type { StandardSchemaV1 } from "@standard-schema/spec";

import { parsePublisherEnv } from "./src/env.ts";

const maxPayloadBytes = 128 * 1024;

/** Who receives a published message. */
export type RealtimeTarget =
  | { readonly userId: string }
  | { readonly userIds: ReadonlyArray<string> }
  | { readonly group: string }
  | { readonly broadcast: true };

/** The part of `IoTDataPlaneClient` the publisher uses. */
export interface RealtimePublisherClient {
  send(command: PublishCommand): Promise<unknown>;
}

export interface RealtimePublisherProps {
  /** IoT data endpoint host. Defaults to `BEESOLVE_REALTIME_ENDPOINT`. */
  readonly endpoint?: string;
  /** Topic scope. Defaults to `BEESOLVE_REALTIME_SCOPE`. */
  readonly scope?: string;
  readonly client?: RealtimePublisherClient;
}

export interface RealtimePublisher {
  /**
   * Validates the payload against the channel schema, then publishes the validated output with
   * QoS 1 to every target group. Throws an `AggregateError` listing the failed topics when any
   * send fails; the other topics are still sent.
   */
  publish<TSchema extends StandardSchemaV1>(props: {
    readonly channel: Channel<string, TSchema>;
    readonly to: RealtimeTarget;
    readonly payload: StandardSchemaV1.InferInput<TSchema>;
  }): Promise<void>;
}

/**
 * Creates a publisher. Endpoint and scope are read from the environment on the first publish,
 * so importing this module never throws.
 */
export function createRealtimePublisher(props: RealtimePublisherProps = {}): RealtimePublisher {
  let resolved: { client: RealtimePublisherClient; scope: string } | undefined;

  function resolve(): { client: RealtimePublisherClient; scope: string } {
    if (resolved != null) return resolved;
    const env = parsePublisherEnv(process.env);
    const scope = props.scope ?? env.scope;
    if (scope == null) throw new Error("Missing realtime scope: set BEESOLVE_REALTIME_SCOPE");
    const client = props.client ?? createClient(props.endpoint ?? env.endpoint);
    resolved = { client, scope };
    return resolved;
  }

  return {
    async publish({ channel, to, payload }) {
      const validated = await parsePayload({ schema: channel.schema, value: payload });
      const body = JSON.stringify(validated);
      const size = Buffer.byteLength(body);
      if (size > maxPayloadBytes) {
        throw new Error(`Payload is ${size} bytes, the maximum is ${maxPayloadBytes} bytes`);
      }
      const groups = resolveGroups(to);
      const { client, scope } = resolve();
      const topics = groups.map((group) => toTopic({ scope, group, channel: channel.name }));
      const results = await Promise.allSettled(
        topics.map((topic) =>
          client.send(new PublishCommand({ topic, payload: Buffer.from(body), qos: 1 })),
        ),
      );
      const failures = results.flatMap((result, index) =>
        result.status === "rejected" ? [{ topic: topics[index], reason: result.reason }] : [],
      );
      if (failures.length === 0) return;
      throw new AggregateError(
        failures.map((failure) => failure.reason),
        `Failed to publish to ${failures.length} of ${topics.length} topics: ${failures
          .map((failure) => failure.topic)
          .join(", ")}`,
      );
    },
  };
}

function createClient(endpoint: string | undefined): RealtimePublisherClient {
  if (endpoint == null) {
    throw new Error("Missing realtime endpoint: set BEESOLVE_REALTIME_ENDPOINT");
  }
  return new IoTDataPlaneClient({ endpoint: `https://${endpoint}` });
}

function resolveGroups(to: RealtimeTarget): Array<string> {
  if ("broadcast" in to) return [broadcastGroup];
  if ("group" in to) return [assertGroupId(to.group)];
  if ("userId" in to) return [assertGroupId(to.userId)];
  return [...new Set(to.userIds)].map(assertGroupId);
}

function assertGroupId(id: string): string {
  if (!isTopicSafeId(id)) throw new Error(`Invalid realtime id: ${JSON.stringify(id)}`);
  return id;
}
