import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { Sha256 } from "@aws-crypto/sha256-js";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  ackKey,
  blobKey,
  instanceKey,
  localRequestSchema,
  replyKey,
  requestTopic,
} from "@beesolve/image-optimizer/local";
import type { LocalReply } from "@beesolve/image-optimizer/local";
import { HttpRequest } from "@smithy/protocol-http";
import { SignatureV4 } from "@smithy/signature-v4";
import { connect } from "mqtt";
import type { MqttClient } from "mqtt";
import * as v from "valibot";

import { resolveLocalPath } from "./resolve.ts";

/** A staged blob older than this is uploaded again, so it outlives the staging bucket lifecycle. */
const blobRefreshMs = 20 * 60 * 60 * 1000;

/**
 * A request that waited longer than this since its receipt is dropped. The Lambda gives up on
 * its own deadline. The `exp` field of the request is not compared to the local clock, because
 * it comes from the clock of the Lambda.
 */
const maxQueueMs = 30_000;

export interface StagingStore {
  /** `undefined` when the object does not exist. */
  head(key: string): Promise<{ lastModified: number } | undefined>;
  put(props: { key: string; body: Uint8Array; contentType: string }): Promise<void>;
}

export interface RequestHandlerProps {
  session: string;
  folder: string;
  store: StagingStore;
  /** How many requests are staged at the same time, the rest wait. */
  concurrency: number;
  now?: () => number;
  /** How long a received request may wait for a free slot before it is dropped. */
  maxQueueMs?: number;
  log?: (line: string) => void;
}

interface HashedFile {
  mtimeMs: number;
  size: number;
  etag: string;
}

/**
 * Handles one message of the request topic. A valid request is acknowledged at once, then the
 * file is hashed, staged as `blobs/<sha256>` when missing or old and answered with a reply
 * object. Invalid requests and requests that waited too long for a free slot are dropped without a reply.
 */
export function createRequestHandler(
  props: RequestHandlerProps,
): (message: string) => Promise<void> {
  const now = props.now ?? Date.now;
  const log = props.log ?? (() => {});
  const queueLimit = props.maxQueueMs ?? maxQueueMs;
  const hashes = new Map<string, HashedFile>();
  const waiting: Array<() => void> = [];
  let running = 0;

  async function acquire(): Promise<void> {
    if (running < props.concurrency) {
      running++;
      return;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  }

  function release(): void {
    const next = waiting.shift();
    if (next == null) running--;
    else next();
  }

  async function writeReply(id: string, reply: LocalReply): Promise<void> {
    await props.store.put({
      key: replyKey({ session: props.session, id }),
      body: new TextEncoder().encode(JSON.stringify(reply)),
      contentType: "application/json",
    });
  }

  async function stage(request: v.InferOutput<typeof localRequestSchema>): Promise<LocalReply> {
    const resolved = await resolveLocalPath({ folder: props.folder, path: request.path });
    if (resolved.status !== "ok") {
      log(`GET ${request.path}  404${resolved.status === "rejected" ? " (rejected)" : ""}`);
      return { status: "missing" };
    }
    if (resolved.size > request.max) {
      log(`GET ${request.path}  too large (${resolved.size} bytes)`);
      return { status: "too_large", size: resolved.size };
    }

    const started = now();
    let hashed = hashes.get(resolved.file);
    let bytes: Uint8Array | undefined;
    if (hashed?.mtimeMs !== resolved.mtimeMs || hashed.size !== resolved.size) {
      bytes = await readFile(resolved.file);
      if (bytes.length > request.max) return { status: "too_large", size: bytes.length };
      hashed = {
        mtimeMs: resolved.mtimeMs,
        size: bytes.length,
        etag: createHash("sha256").update(bytes).digest("hex"),
      };
      hashes.set(resolved.file, hashed);
    }

    const blob = blobKey(hashed.etag);
    const existing = await props.store.head(blob);
    const uploaded = existing == null || now() - existing.lastModified > blobRefreshMs;
    if (uploaded) {
      bytes ??= await readFile(resolved.file);
      await props.store.put({ key: blob, body: bytes, contentType: resolved.contentType });
    }
    log(
      `GET ${request.path}  ${hashed.size} bytes  sha ${hashed.etag.slice(0, 8)}  ${uploaded ? "uploaded" : "cached"}  ${now() - started} ms`,
    );
    return {
      status: "ok",
      etag: hashed.etag,
      size: hashed.size,
      contentType: resolved.contentType,
    };
  }

  return async (message) => {
    const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), localRequestSchema), message);
    if (!parsed.success) return;
    const request = parsed.output;
    const received = now();

    try {
      await props.store.put({
        key: ackKey({ session: props.session, id: request.id }),
        body: new Uint8Array(),
        contentType: "application/octet-stream",
      });
      await acquire();
      try {
        if (now() - received > queueLimit) return;
        let reply: LocalReply;
        try {
          reply = await stage(request);
        } catch (error) {
          log(`GET ${request.path}  failed: ${describe(error)}`);
          reply = { status: "error", message: "The local client could not stage the file" };
        }
        await writeReply(request.id, reply);
      } finally {
        release();
      }
    } catch (error) {
      log(`Request ${request.id} failed: ${describe(error)}`);
    }
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface S3StoreProps {
  client: S3Client;
  bucket: string;
}

export function createS3Store(props: S3StoreProps): StagingStore {
  return {
    async head(key) {
      try {
        const result = await props.client.send(
          new HeadObjectCommand({ Bucket: props.bucket, Key: key }),
        );
        return { lastModified: result.LastModified?.getTime() ?? 0 };
      } catch (error) {
        if (error instanceof Error && (error.name === "NotFound" || error.name === "NoSuchKey")) {
          return undefined;
        }
        throw error;
      }
    },
    async put(putProps) {
      await props.client.send(
        new PutObjectCommand({
          Bucket: props.bucket,
          Key: putProps.key,
          Body: putProps.body,
          ContentLength: putProps.body.length,
          ContentType: putProps.contentType,
        }),
      );
    },
  };
}

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string | undefined;
}

export interface PresignUrlProps {
  endpoint: string;
  region: string;
  credentials: AwsCredentials;
}

/**
 * Presigned WebSocket URL of the IoT data endpoint. The session token is added after signing,
 * IoT rejects the connection when it is part of the signature.
 */
export async function presignUrl(props: PresignUrlProps): Promise<string> {
  const signer = new SignatureV4({
    service: "iotdevicegateway",
    region: props.region,
    sha256: Sha256,
    credentials: {
      accessKeyId: props.credentials.accessKeyId,
      secretAccessKey: props.credentials.secretAccessKey,
    },
  });
  const signed = await signer.presign(
    new HttpRequest({
      protocol: "wss:",
      method: "GET",
      hostname: props.endpoint,
      path: "/mqtt",
      headers: { host: props.endpoint },
    }),
    {
      expiresIn: 300,
      unsignableHeaders: new Set(["host"]),
      signableHeaders: new Set(["host"]),
    },
  );
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(signed.query ?? {})) {
    if (typeof value === "string") query.append(name, value);
  }
  const token =
    props.credentials.sessionToken == null
      ? ""
      : `&X-Amz-Security-Token=${encodeURIComponent(props.credentials.sessionToken)}`;
  return `wss://${props.endpoint}/mqtt?${query.toString()}${token}`;
}

export interface ServeSettings {
  scope: string;
  region: string;
  iotEndpoint: string;
  bucket: string;
}

export interface ServeProps {
  session: string;
  folder: string;
  settings: ServeSettings;
  credentials: () => Promise<AwsCredentials>;
  concurrency: number;
  /** Start although an instance marker exists, for a marker left behind by a killed client. */
  force: boolean;
  log: (line: string) => void;
}

export interface RunningServer {
  stop: () => Promise<void>;
}

/**
 * Connects to AWS IoT Core, subscribes to the request topic of the session and answers requests
 * until `stop` is called. Writes the instance marker once and deletes it on `stop` only while it still holds the instance id of this client.
 */
export async function serve(props: ServeProps): Promise<RunningServer> {
  const { settings, session } = props;
  const s3 = new S3Client({ region: settings.region, credentials: props.credentials });
  const marker = instanceKey(session);

  if (!props.force && (await markerExists({ s3, bucket: settings.bucket, key: marker }))) {
    throw new Error(
      "Another client is already serving this session. Stop it, or pass --force when it was killed without cleaning up.",
    );
  }
  const instance = randomUUID();
  const releaseMarker = () =>
    releaseInstanceMarker({
      instance,
      read: async () => {
        const result = await s3.send(
          new GetObjectCommand({ Bucket: settings.bucket, Key: marker }),
        );
        return result.Body?.transformToString();
      },
      remove: async () => {
        await s3.send(new DeleteObjectCommand({ Bucket: settings.bucket, Key: marker }));
      },
    });
  await s3.send(
    new PutObjectCommand({
      Bucket: settings.bucket,
      Key: marker,
      Body: JSON.stringify({ instance, folder: basename(props.folder) }),
      ContentType: "application/json",
    }),
  );

  const handle = createRequestHandler({
    session,
    folder: props.folder,
    store: createS3Store({ client: s3, bucket: settings.bucket }),
    concurrency: props.concurrency,
    log: props.log,
  });
  const topic = requestTopic({ scope: settings.scope, session });

  let stopped = false;
  let client: MqttClient | undefined;
  let attempt = 0;

  async function open(): Promise<void> {
    const url = await presignUrl({
      endpoint: settings.iotEndpoint,
      region: settings.region,
      credentials: await props.credentials(),
    });
    const next = connect(url, {
      clientId: `image-local-${instance}`,
      protocolVersion: 4,
      reconnectPeriod: 0,
      connectTimeout: 10_000,
    });
    client = next;
    next.on("message", (_topic, payload) => void handle(payload.toString()));
    await new Promise<void>((resolve, reject) => {
      let ready = false;
      next.once("connect", () => {
        next.subscribe(topic, { qos: 1 }, (error) => {
          if (error != null) {
            reject(error);
            return;
          }
          ready = true;
          attempt = 0;
          resolve();
        });
      });
      next.on("error", (error) => {
        if (!ready) reject(error);
        else props.log(`Connection error: ${error.message}`);
      });
      next.on("close", () => {
        if (!ready) reject(new Error("The connection to AWS IoT Core was closed"));
        else if (!stopped) {
          props.log("Disconnected, reconnecting");
          void reconnect();
        }
      });
    });
  }

  async function reconnect(): Promise<void> {
    while (!stopped) {
      const delay = Math.min(1000 * 2 ** attempt, 30_000);
      attempt++;
      await sleep(delay);
      if (stopped) return;
      try {
        await open();
        props.log("Reconnected");
        return;
      } catch (error) {
        props.log(`Reconnect failed: ${describe(error)}`);
      }
    }
  }

  try {
    await open();
  } catch (error) {
    client?.end(true);
    await releaseMarker();
    throw error;
  }

  return {
    async stop() {
      stopped = true;
      client?.end(true);
      await releaseMarker();
    },
  };
}

interface MarkerExistsProps {
  s3: S3Client;
  bucket: string;
  key: string;
}

async function markerExists(props: MarkerExistsProps): Promise<boolean> {
  try {
    await props.s3.send(new HeadObjectCommand({ Bucket: props.bucket, Key: props.key }));
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === "NotFound") return false;
    throw error;
  }
}

export interface ReleaseInstanceMarkerProps {
  /** Body of the marker object, `undefined` when it does not exist. */
  read: () => Promise<string | undefined>;
  remove: () => Promise<void>;
  instance: string;
}

/** Deletes the instance marker only while it still holds the given instance id. */
export async function releaseInstanceMarker(props: ReleaseInstanceMarkerProps): Promise<void> {
  let owner: unknown;
  try {
    const body: unknown = JSON.parse((await props.read()) ?? "");
    owner =
      typeof body === "object" && body != null
        ? (body as { instance?: unknown }).instance
        : undefined;
  } catch {
    return;
  }
  if (owner === props.instance) await props.remove();
}
