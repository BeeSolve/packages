import type { StandardSchemaV1 } from "@standard-schema/spec";

/** Group id that every connected client receives. */
export const broadcastGroup = "__all__" as const;

/** A named realtime channel with the schema its payloads must satisfy. */
export interface Channel<TName extends string, TSchema extends StandardSchemaV1> {
  readonly name: TName;
  readonly schema: TSchema;
}

/** Thrown by `parsePayload` when a payload does not satisfy the channel schema. */
export class RealtimePayloadError extends Error {
  readonly issues: ReadonlyArray<StandardSchemaV1.Issue>;

  constructor(issues: ReadonlyArray<StandardSchemaV1.Issue>) {
    super(`Invalid realtime payload: ${issues.map((issue) => issue.message).join("; ")}`);
    this.name = "RealtimePayloadError";
    this.issues = issues;
  }
}

/** Throws when the name is not 1-6 levels of [A-Za-z0-9_-] separated by "/". */
export function defineChannel<TName extends string, TSchema extends StandardSchemaV1>(props: {
  readonly name: TName;
  readonly schema: TSchema;
}): Channel<TName, TSchema> {
  assertChannelName(props.name);
  return { name: props.name, schema: props.schema };
}

/** Validates with `schema["~standard"].validate`, throws `RealtimePayloadError` listing issues. */
export async function parsePayload<TSchema extends StandardSchemaV1>(props: {
  readonly schema: TSchema;
  readonly value: unknown;
}): Promise<StandardSchemaV1.InferOutput<TSchema>> {
  const result = await props.schema["~standard"].validate(props.value);
  if (result.issues != null) {
    throw new RealtimePayloadError(result.issues);
  }
  return result.value;
}

/** [A-Za-z0-9_-]{1,128}. Used for scope, userId and group ids. */
export function isTopicSafeId(value: string): boolean {
  return topicSafeIdPattern.test(value);
}

/** Builds `<scope>/<group>/<channel>`. Throws on unsafe ids, invalid channel or topics of 256 bytes or more. */
export function toTopic(props: {
  readonly scope: string;
  readonly group: string;
  readonly channel: string;
}): string {
  assertTopicSafeId({ label: "scope", value: props.scope });
  assertTopicSafeId({ label: "group", value: props.group });
  assertChannelName(props.channel);
  const topic = `${props.scope}/${props.group}/${props.channel}`;
  assertTopicLength(topic);
  return topic;
}

/** Builds the `<scope>/+/<channel>` filter that matches every group of a channel. */
export function toSubscriptionFilter(props: {
  readonly scope: string;
  readonly channel: string;
}): string {
  assertTopicSafeId({ label: "scope", value: props.scope });
  assertChannelName(props.channel);
  const filter = `${props.scope}/+/${props.channel}`;
  assertTopicLength(filter);
  return filter;
}

/** Splits a topic into group and channel. Returns null for a foreign scope or a malformed topic. */
export function parseTopic(props: {
  readonly scope: string;
  readonly topic: string;
}): { group: string; channel: string } | null {
  if (!isTopicSafeId(props.scope)) return null;
  const prefix = `${props.scope}/`;
  if (!props.topic.startsWith(prefix)) return null;
  const rest = props.topic.slice(prefix.length);
  const separator = rest.indexOf("/");
  if (separator === -1) return null;
  const group = rest.slice(0, separator);
  const channel = rest.slice(separator + 1);
  if (!isTopicSafeId(group)) return null;
  if (!channelNamePattern.test(channel)) return null;
  return { group, channel };
}

const topicSafeIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const channelNamePattern = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+){0,5}$/;
const maxTopicBytes = 256;

function assertChannelName(name: string): void {
  if (!channelNamePattern.test(name)) {
    throw new Error(
      `Invalid channel name "${name}": expected 1-6 levels of [A-Za-z0-9_-] separated by "/"`,
    );
  }
}

function assertTopicSafeId(props: { readonly label: string; readonly value: string }): void {
  if (!isTopicSafeId(props.value)) {
    throw new Error(`Invalid ${props.label} "${props.value}": expected [A-Za-z0-9_-]{1,128}`);
  }
}

function assertTopicLength(topic: string): void {
  if (new TextEncoder().encode(topic).length >= maxTopicBytes) {
    throw new Error(`Topic is ${maxTopicBytes} bytes or longer: "${topic}"`);
  }
}

/** A message too large for one MQTT publish, or one whose body could be mistaken for a chunk. */
export interface ChunkEnvelope {
  /** Protocol marker and version. Always 1. */
  readonly $rt: 1;
  /** Shared by every chunk of one message on one topic. */
  readonly id: string;
  /** 0-based position of this chunk. */
  readonly seq: number;
  /** Number of chunks of the message. */
  readonly total: number;
  /** UTF-8 byte length of the complete JSON body. */
  readonly len: number;
  /** Slice of the JSON body text. Concatenating the slices in `seq` order restores the body. */
  readonly data: string;
}

/** AWS IoT Core rejects MQTT payloads above 128 KB. Chunks stay below it by default. */
export const defaultMaxChunkBytes: number = 100 * 1024;

/** Largest JSON body the chunk protocol carries. Clients drop larger announced bodies. */
export const maxChunkedBodyBytes: number = 32 * 1024 * 1024;

/** Largest chunk count a client reassembles. */
export const maxChunkCount: number = 4096;

/**
 * Splits a JSON body into serialized `ChunkEnvelope`s, each at most `maxChunkBytes` UTF-8 bytes.
 * Slices never separate a surrogate pair. Always returns at least one chunk. Throws when
 * `maxChunkBytes` leaves no room for data, the id is invalid or the body needs more than
 * `maxChunkCount` chunks.
 */
export function splitIntoChunks(props: {
  readonly body: string;
  readonly maxChunkBytes?: number;
  readonly id?: string;
}): Array<string> {
  const { body, maxChunkBytes = defaultMaxChunkBytes } = props;
  const id = props.id ?? randomChunkId();
  if (!chunkIdPattern.test(id)) {
    throw new Error(`Invalid chunk id "${id}": expected [A-Za-z0-9_-]{8,32}`);
  }
  const len = new TextEncoder().encode(body).length;
  const overhead = JSON.stringify({
    $rt: 1,
    id,
    seq: maxDigits,
    total: maxDigits,
    len,
    data: "",
  }).length;
  const budget = maxChunkBytes - overhead;
  if (!Number.isInteger(budget) || budget < maxEscapedCodePointBytes) {
    throw new Error(`maxChunkBytes ${maxChunkBytes} is too small, use at least ${overhead + 6}`);
  }
  const slices: Array<string> = [];
  let start = 0;
  let used = 0;
  let index = 0;
  for (const character of body) {
    const cost = escapedBytes(character);
    if (used + cost > budget) {
      slices.push(body.slice(start, index));
      start = index;
      used = 0;
    }
    used += cost;
    index += character.length;
  }
  slices.push(body.slice(start));
  if (slices.length > maxChunkCount) {
    throw new Error(`Payload needs ${slices.length} chunks, the maximum is ${maxChunkCount}`);
  }
  return slices.map((data, seq) =>
    JSON.stringify({ $rt: 1, id, seq, total: slices.length, len, data }),
  );
}

/**
 * Returns the envelope when the payload is a chunk and null for any other message. Throws
 * `RealtimePayloadError` when the payload claims to be a chunk but is malformed or out of bounds.
 */
export function parseChunk(payload: string): ChunkEnvelope | null {
  if (!payload.startsWith(chunkPrefix)) return null;
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    throw chunkError("Chunk is not valid JSON");
  }
  if (typeof value !== "object" || value == null) throw chunkError("Chunk is not an object");
  const version: unknown = Reflect.get(value, "$rt");
  const id: unknown = Reflect.get(value, "id");
  const seq: unknown = Reflect.get(value, "seq");
  const total: unknown = Reflect.get(value, "total");
  const len: unknown = Reflect.get(value, "len");
  const data: unknown = Reflect.get(value, "data");
  if (version !== 1) throw chunkError("Unsupported chunk version");
  if (typeof id !== "string" || !chunkIdPattern.test(id)) throw chunkError("Invalid chunk id");
  if (typeof data !== "string") throw chunkError("Chunk data is not a string");
  if (!isIntegerInRange(total, 1, maxChunkCount)) throw chunkError("Invalid chunk total");
  if (!isIntegerInRange(seq, 0, total - 1)) throw chunkError("Invalid chunk seq");
  if (!isIntegerInRange(len, 0, maxChunkedBodyBytes)) throw chunkError("Invalid chunk len");
  return { $rt: 1, id, seq, total, len, data };
}

const chunkPrefix = '{"$rt":';
const chunkIdPattern = /^[A-Za-z0-9_-]{8,32}$/;
const maxDigits = 9_999_999_999;
const maxEscapedCodePointBytes = 6;

function randomChunkId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

function escapedBytes(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  if (code < 0x80) return JSON.stringify(character).length - 2;
  if (code < 0x800) return 2;
  if (code >= 0xd800 && code <= 0xdfff) return maxEscapedCodePointBytes;
  return code < 0x10000 ? 3 : 4;
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function chunkError(message: string): RealtimePayloadError {
  return new RealtimePayloadError([{ message }]);
}
