import * as v from "valibot";

/**
 * Messages and object keys shared by the dev variant of the image optimizer Lambda and the
 * local client. The Lambda publishes a request, the client writes an ack object at once and a
 * reply object when the file is staged. Image bytes never travel over MQTT.
 */

/** How long the Lambda waits for the ack before it answers that no client is connected. */
export const ackTimeoutMs = 2000;

export const sessionPattern = /^[a-z2-7]{26}$/;
export const scopePattern = /^[a-z0-9-]{1,32}$/;

export const localRequestSchema = v.object({
  version: v.literal(1),
  id: v.pipe(v.string(), v.regex(/^[0-9a-f]{32}$/)),
  path: v.pipe(v.string(), v.maxLength(1024)),
  max: v.pipe(v.number(), v.integer(), v.minValue(1)),
  exp: v.pipe(v.number(), v.integer()),
});

export type LocalRequest = v.InferOutput<typeof localRequestSchema>;

export const localReplySchema = v.variant("status", [
  v.object({
    status: v.literal("ok"),
    etag: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
    size: v.pipe(v.number(), v.integer(), v.minValue(0)),
    contentType: v.string(),
  }),
  v.object({ status: v.literal("missing") }),
  v.object({ status: v.literal("too_large"), size: v.number() }),
  v.object({ status: v.literal("error"), message: v.string() }),
]);

export type LocalReply = v.InferOutput<typeof localReplySchema>;

export interface RequestTopicProps {
  scope: string;
  session: string;
}

export function requestTopic(props: RequestTopicProps): string {
  return `${props.scope}/${props.session}/req`;
}

export interface SessionIdProps {
  session: string;
  id: string;
}

/** Written by the client with the result of one request. */
export function replyKey(props: SessionIdProps): string {
  return `res/${props.session}/${props.id}.json`;
}

/** Written by the client as soon as it receives one request, so the Lambda knows it is listening. */
export function ackKey(props: SessionIdProps): string {
  return `ack/${props.session}/${props.id}`;
}

/** Content addressed staged copy of a local file. */
export function blobKey(etag: string): string {
  return `blobs/${etag}`;
}

/**
 * Written by the client once at start and deleted on exit, so a second client for the same
 * session can be refused. Never read by the Lambda.
 */
export function instanceKey(session: string): string {
  return `instance/${session}.json`;
}
