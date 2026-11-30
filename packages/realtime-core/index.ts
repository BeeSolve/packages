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
