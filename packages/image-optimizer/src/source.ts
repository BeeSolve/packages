import { S3Client } from "bun";
import * as v from "valibot";

import {
  ackKey,
  ackTimeoutMs,
  blobKey,
  localReplySchema,
  replyKey,
  requestTopic,
} from "./localProtocol";
import type { LocalRequest } from "./localProtocol";

export interface SourceStat {
  etag: string;
  size: number;
  contentType: string;
}

export interface ReadRangeProps {
  key: string;
  length: number;
}

export interface ImageSource {
  /** Returns `undefined` when the object does not exist. */
  stat(key: string): Promise<SourceStat | undefined>;
  /** Reads the first `length` bytes (or the whole object when it is shorter). */
  readRange(props: ReadRangeProps): Promise<Uint8Array>;
  read(key: string): Promise<Uint8Array>;
  stream(key: string): ReadableStream<Uint8Array>;
}

export interface BunImageSourceProps {
  bucket: string;
}

export function createBunImageSource(props: BunImageSourceProps): ImageSource {
  const client = new S3Client({ bucket: props.bucket });

  return {
    async stat(key) {
      try {
        const stat = await client.file(key).stat();
        return { etag: stat.etag, size: stat.size, contentType: stat.type };
      } catch (error) {
        if (isNotFoundError(error)) return undefined;
        throw error;
      }
    },
    async readRange(rangeProps) {
      const buffer = await client.file(rangeProps.key).slice(0, rangeProps.length).arrayBuffer();
      return new Uint8Array(buffer);
    },
    async read(key) {
      return new Uint8Array(await client.file(key).arrayBuffer());
    },
    stream(key) {
      return client.file(key).stream();
    },
  };
}

export type LocalSourceErrorCode = "not_connected" | "timeout" | "too_large" | "client_error";

/** A local image request that cannot be answered, mapped to an HTTP status by the dev handler. */
export class LocalSourceError extends Error {
  readonly code: LocalSourceErrorCode;
  readonly size?: number;

  constructor(props: { code: LocalSourceErrorCode; message: string; size?: number }) {
    super(props.message);
    this.name = "LocalSourceError";
    this.code = props.code;
    if (props.size != null) this.size = props.size;
  }
}

export interface LocalImageSourceProps {
  session: string;
  scope: string;
  /** Staging bucket the client writes acks, replies and blobs to. */
  bucket: string;
  /** How long the client has to stage the file, counted from the publish. */
  requestTimeoutMs: number;
  /** Largest file the client may stage. */
  maxSourceBytes: number;
  /** Publishes a message to an IoT topic with QoS 1. */
  publish: (props: { topic: string; payload: string }) => Promise<void>;
  /** Reads an object of the staging bucket, `undefined` when it does not exist. */
  readObject?: (key: string) => Promise<Uint8Array | undefined>;
  now?: () => number;
}

const pollIntervalsMs = [50, 100, 150, 250];

/**
 * Source for the files of one local client session. `stat` publishes a request, waits for the
 * client's ack (`not_connected` when it does not come within `ackTimeoutMs`), then for the reply
 * until the request expires (`timeout`). The bytes are then read from the content addressed blob
 * the client staged, so range reads, reads and streams behave like the S3 source.
 */
export function createLocalImageSource(props: LocalImageSourceProps): ImageSource {
  const now = props.now ?? Date.now;
  const readObject = props.readObject ?? createStagingReader(props.bucket);
  const staged = createBunImageSource({ bucket: props.bucket });
  const etags = new Map<string, string>();

  function blob(key: string): string {
    const etag = etags.get(key);
    if (etag == null) throw new Error(`stat was not called for ${key}`);
    return blobKey(etag);
  }

  return {
    async stat(key) {
      const started = now();
      const request: LocalRequest = {
        version: 1,
        id: crypto.randomUUID().replaceAll("-", ""),
        path: key,
        max: props.maxSourceBytes,
        exp: started + props.requestTimeoutMs,
      };
      await props.publish({
        topic: requestTopic({ scope: props.scope, session: props.session }),
        payload: JSON.stringify(request),
      });

      const replyBytes = await awaitReply({
        readObject,
        now,
        started,
        deadline: request.exp,
        ack: ackKey({ session: props.session, id: request.id }),
        reply: replyKey({ session: props.session, id: request.id }),
      });
      const parsed = v.safeParse(
        v.pipe(v.string(), v.parseJson(), localReplySchema),
        new TextDecoder().decode(replyBytes),
      );
      if (!parsed.success) {
        throw new LocalSourceError({
          code: "client_error",
          message: "Local image client sent an invalid reply",
        });
      }
      const reply = parsed.output;
      if (reply.status === "missing") return undefined;
      if (reply.status === "too_large") {
        throw new LocalSourceError({
          code: "too_large",
          message: "Local file is too large",
          size: reply.size,
        });
      }
      if (reply.status === "error") {
        throw new LocalSourceError({ code: "client_error", message: reply.message });
      }
      etags.set(key, reply.etag);
      return { etag: reply.etag, size: reply.size, contentType: reply.contentType };
    },
    readRange: (rangeProps) =>
      staged.readRange({ key: blob(rangeProps.key), length: rangeProps.length }),
    read: (key) => staged.read(blob(key)),
    stream: (key) => staged.stream(blob(key)),
  };
}

interface AwaitReplyProps {
  readObject: (key: string) => Promise<Uint8Array | undefined>;
  now: () => number;
  started: number;
  deadline: number;
  ack: string;
  reply: string;
}

async function awaitReply(props: AwaitReplyProps): Promise<Uint8Array> {
  let acked = false;
  for (let attempt = 0; ; attempt++) {
    const reply = await props.readObject(props.reply);
    if (reply != null) return reply;
    acked = acked || (await props.readObject(props.ack)) != null;
    const current = props.now();
    if (!acked && current - props.started >= ackTimeoutMs) {
      throw new LocalSourceError({
        code: "not_connected",
        message: "Local image client is not connected",
      });
    }
    if (current >= props.deadline) {
      throw new LocalSourceError({
        code: "timeout",
        message: "Local image client did not answer in time",
      });
    }
    await Bun.sleep(pollIntervalsMs[Math.min(attempt, pollIntervalsMs.length - 1)] ?? 250);
  }
}

function createStagingReader(bucket: string): (key: string) => Promise<Uint8Array | undefined> {
  const client = new S3Client({ bucket });
  return async (key) => {
    try {
      return new Uint8Array(await client.file(key).arrayBuffer());
    } catch (error) {
      if (isNotFoundError(error)) return undefined;
      throw error;
    }
  };
}

export function isNotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error == null || !("code" in error)) return false;
  return error.code === "NoSuchKey" || error.code === "NotFound";
}
