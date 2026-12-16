import { IoTDataPlaneClient, PublishCommand } from "@aws-sdk/client-iot-data-plane";
import type { Channel } from "@beesolve/realtime-core";
import {
  broadcastGroup,
  defaultMaxChunkBytes,
  isTopicSafeId,
  maxChunkedBodyBytes,
  parsePayload,
  splitIntoChunks,
  toTopic,
} from "@beesolve/realtime-core";
import type { StandardSchemaV1 } from "@standard-schema/spec";

import { parsePublisherEnv } from "./src/env.ts";

const defaultMaxPayloadBytes = 16 * 1024 * 1024;
const awsMaxPayloadBytes = 128 * 1024;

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
  /**
   * Largest JSON body `publish()` accepts. Larger bodies throw. Defaults to 16 MiB and cannot
   * exceed the 32 MiB the client reassembles.
   */
  readonly maxPayloadBytes?: number;
  /**
   * Largest size of one MQTT publish in bytes, envelope included. Bodies above it are split into
   * chunks. Defaults to 100 KiB, below the 128 KB AWS IoT Core limit.
   */
  readonly maxChunkBytes?: number;
}

export interface RealtimePublisher {
  /**
   * Validates the payload against the channel schema, then publishes the validated output with
   * QoS 1 to every target group. A body above `maxChunkBytes` is split into chunks that the
   * client reassembles. Each chunk is metered in 5 KB increments, so a full 100 KiB chunk is
   * billed as about 20 messages. Throws when the body exceeds `maxPayloadBytes`. Throws an
   * `AggregateError` listing the failed topics when any send fails; the other topics are still
   * sent.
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
  const maxPayloadBytes = props.maxPayloadBytes ?? defaultMaxPayloadBytes;
  const maxChunkBytes = props.maxChunkBytes ?? defaultMaxChunkBytes;
  if (!(maxPayloadBytes > 0 && maxPayloadBytes <= maxChunkedBodyBytes)) {
    throw new Error(`maxPayloadBytes must be between 1 and ${maxChunkedBodyBytes}`);
  }
  if (!(maxChunkBytes > 0 && maxChunkBytes <= awsMaxPayloadBytes)) {
    throw new Error(`maxChunkBytes must be between 1 and ${awsMaxPayloadBytes}`);
  }
  // Throws when maxChunkBytes leaves no room for chunk data.
  splitIntoChunks({ body: "0", maxChunkBytes });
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
      const chunked = size > maxChunkBytes || hasReservedKey(validated);
      const groups = resolveGroups(to);
      const { client, scope } = resolve();
      const topics = groups.map((group) => toTopic({ scope, group, channel: channel.name }));
      // Split once before the fan-out. Subscribers key assemblies by topic and id, so topics can
      // share the id.
      const messages = chunked ? splitIntoChunks({ body, maxChunkBytes }) : [body];
      const attempts = chunked ? chunkSendAttempts : 1;
      const results = await Promise.allSettled(
        topics.map(async (topic) => {
          for (const message of messages) {
            const command = new PublishCommand({ topic, payload: Buffer.from(message), qos: 1 });
            for (let attempt = 1; ; attempt++) {
              try {
                await client.send(command);
                break;
              } catch (error) {
                if (attempt >= attempts) throw error;
              }
            }
          }
        }),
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

const chunkSendAttempts = 2;

function hasReservedKey(value: unknown): boolean {
  return typeof value === "object" && value != null && !Array.isArray(value) && "$rt" in value;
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
