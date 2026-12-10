import {
  RealtimePayloadError,
  isTopicSafeId,
  maxChunkedBodyBytes,
  parseChunk,
  parsePayload,
  parseTopic,
  toSubscriptionFilter,
} from "@beesolve/realtime-core";
import type { Channel, ChunkEnvelope } from "@beesolve/realtime-core";
import type { StandardSchemaV1 } from "@standard-schema/spec";

import { pahoTransport } from "../paho.ts";
import type { RealtimeTransport, RealtimeTransportFactory } from "../transport.ts";

export type RealtimeStatus = "idle" | "connecting" | "connected" | "reconnecting" | "blocked";

export interface RealtimeClientProps {
  /** Topic scope shared with the server. Messages of other scopes are ignored. */
  readonly scope: string;
  /** Defaults to `wss://${location.host}/mqtt`. */
  readonly url?: string;
  /** Defaults to a lazily loaded paho-mqtt transport. */
  readonly transport?: RealtimeTransportFactory;
  /** Checked before every connection attempt. Returning false sets the status to `blocked`. */
  readonly canConnect?: () => boolean | Promise<boolean>;
  /** Backoff bounds with full jitter. Defaults to 1000 and 30000. */
  readonly retry?: { readonly initialDelayMs?: number; readonly maxDelayMs?: number };
  /** Delay between the last unsubscribe and the disconnect. Defaults to 30000. */
  readonly inactivityTimeoutMs?: number;
  /** MQTT keepalive, at least 30 because shorter pings are billed. Defaults to 60. */
  readonly keepAliveSeconds?: number;
  /** Subscription QoS. Defaults to 0, which is cheaper. Use 1 to get broker acknowledgements. */
  readonly qos?: 0 | 1;
  /**
   * How long an incomplete chunked message waits for its missing chunks before it is dropped and
   * reported through `onInvalid`. Counted from the first chunk. Defaults to 30000.
   */
  readonly chunkTimeoutMs?: number;
}

export interface RealtimeSubscribeOptions {
  /**
   * Called when a payload is not valid JSON or does not satisfy the channel schema, and when a
   * chunked message is malformed, inconsistent or incomplete after `chunkTimeoutMs`.
   */
  readonly onInvalid?: (error: RealtimePayloadError) => void;
}

export interface RealtimeClient {
  /** Registers a handler. Connects lazily. Returns a function that removes the handler. */
  subscribe<TSchema extends StandardSchemaV1>(
    channel: Channel<string, TSchema>,
    handler: (payload: StandardSchemaV1.InferOutput<TSchema>) => void,
    options?: RealtimeSubscribeOptions,
  ): () => void;
  /** Listens to status changes. Returns a function that removes the listener. */
  onStatus(listener: (status: RealtimeStatus) => void): () => void;
  /** Drops the current connection and connects again right away. */
  reconnect(): void;
  /** Closes the connection. A later `subscribe` or `reconnect` connects again. */
  disconnect(): void;
}

/** Creates a client that shares one MQTT subscription per channel and reconnects with backoff. */
export function createRealtimeClient(props: RealtimeClientProps): RealtimeClient {
  const {
    scope,
    canConnect,
    keepAliveSeconds = defaultKeepAliveSeconds,
    qos = 0,
    inactivityTimeoutMs = defaultInactivityTimeoutMs,
    chunkTimeoutMs = defaultChunkTimeoutMs,
  } = props;
  const initialDelayMs = props.retry?.initialDelayMs ?? defaultInitialDelayMs;
  const maxDelayMs = props.retry?.maxDelayMs ?? defaultMaxDelayMs;
  const createTransport = props.transport ?? pahoTransport();

  if (!isTopicSafeId(scope)) {
    throw new Error(`Invalid scope "${scope}": expected [A-Za-z0-9_-]{1,128}`);
  }
  if (keepAliveSeconds < minKeepAliveSeconds) {
    throw new Error(
      `keepAliveSeconds must be at least ${minKeepAliveSeconds} (shorter pings are billed), got ${keepAliveSeconds}`,
    );
  }

  const channels: Record<string, Set<ChannelHandler>> = {};
  const statusListeners = new Set<(status: RealtimeStatus) => void>();
  const subscribedFilters = new Set<string>();
  const assemblies = new Map<string, Assembly>();
  const settled = new Map<string, ReturnType<typeof setTimeout>>();

  let status: RealtimeStatus = "idle";
  let transport: RealtimeTransport | undefined;
  let activeTransport: RealtimeTransport | undefined;
  let attempt = 0;
  let attemptId = 0;
  let closed = false;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let syncRunning = false;
  let syncAgain = false;
  let inactivityTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let stableTimer: ReturnType<typeof setTimeout> | undefined;

  return { subscribe, onStatus, reconnect, disconnect };

  function subscribe<TSchema extends StandardSchemaV1>(
    channel: Channel<string, TSchema>,
    handler: (payload: StandardSchemaV1.InferOutput<TSchema>) => void,
    options?: RealtimeSubscribeOptions,
  ): () => void {
    toSubscriptionFilter({ scope, channel: channel.name });
    const entry: ChannelHandler = async (incoming) => {
      if ("error" in incoming) {
        reportInvalid({ error: incoming.error, onInvalid: options?.onInvalid });
        return;
      }
      try {
        const payload = await parsePayload({ schema: channel.schema, value: incoming.value });
        handler(payload);
      } catch (error) {
        if (error instanceof RealtimePayloadError) {
          reportInvalid({ error, onInvalid: options?.onInvalid });
          return;
        }
        console.error("[realtime] handler failed", error);
      }
    };
    const handlers = (channels[channel.name] ??= new Set());
    handlers.add(entry);
    closed = false;
    clearTimeout(inactivityTimer);
    inactivityTimer = undefined;
    scheduleSync();

    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      handlers.delete(entry);
      if (handlers.size === 0 && channels[channel.name] === handlers) delete channels[channel.name];
      if (Object.keys(channels).length === 0) startInactivityTimer();
      scheduleSync();
    };
  }

  function onStatus(listener: (status: RealtimeStatus) => void): () => void {
    statusListeners.add(listener);
    return () => {
      statusListeners.delete(listener);
    };
  }

  function reconnect(): void {
    closed = false;
    teardown();
    attempt = 0;
    if (hasSubscriptions()) void connectAttempt();
  }

  function disconnect(): void {
    closed = true;
    teardown();
    setStatus("idle");
  }

  function setStatus(next: RealtimeStatus): void {
    if (status === next) return;
    status = next;
    debug("status", next);
    for (const listener of statusListeners) {
      try {
        listener(next);
      } catch (error) {
        console.error("[realtime] status listener failed", error);
      }
    }
  }

  function hasSubscriptions(): boolean {
    return Object.keys(channels).length > 0;
  }

  function teardown(): void {
    attemptId++;
    clearTimeout(retryTimer);
    clearTimeout(stableTimer);
    clearTimeout(syncTimer);
    clearTimeout(inactivityTimer);
    retryTimer = stableTimer = syncTimer = inactivityTimer = undefined;
    const previous = transport;
    transport = activeTransport = undefined;
    subscribedFilters.clear();
    clearAssemblies();
    if (previous != null) {
      try {
        previous.disconnect();
      } catch (error) {
        debug("disconnect failed", error);
      }
    }
  }

  function startInactivityTimer(): void {
    clearTimeout(inactivityTimer);
    inactivityTimer = setTimeout(() => {
      inactivityTimer = undefined;
      debug("disconnecting after inactivity");
      teardown();
      setStatus("idle");
    }, inactivityTimeoutMs);
  }

  function scheduleSync(): void {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = undefined;
      void sync();
    }, syncDebounceMs);
  }

  async function sync(): Promise<void> {
    if (syncRunning) {
      syncAgain = true;
      return;
    }
    if (closed) return;
    if (!hasSubscriptions() && transport == null) return;
    if (transport == null) {
      if (status === "idle") {
        attempt = 0;
        void connectAttempt();
      }
      return;
    }
    if (activeTransport == null) return;
    syncRunning = true;
    try {
      do {
        syncAgain = false;
        await applySubscriptions(activeTransport);
      } while (syncAgain && activeTransport != null);
    } finally {
      syncRunning = false;
    }
  }

  async function applySubscriptions(target: RealtimeTransport): Promise<void> {
    const wanted = new Set(
      Object.keys(channels).map((name) => toSubscriptionFilter({ scope, channel: name })),
    );
    for (const filter of subscribedFilters) {
      if (wanted.has(filter)) continue;
      subscribedFilters.delete(filter);
      try {
        await target.unsubscribe(filter);
        debug("unsubscribed", filter);
      } catch (error) {
        console.error("[realtime] unsubscribe failed", filter, error);
      }
    }
    for (const filter of wanted) {
      if (subscribedFilters.has(filter)) continue;
      await target.subscribe({ filter, qos });
      subscribedFilters.add(filter);
      debug("subscribed", filter);
    }
  }

  async function connectAttempt(): Promise<void> {
    const id = ++attemptId;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    setStatus(attempt === 0 ? "connecting" : "reconnecting");

    if (canConnect != null) {
      let allowed: boolean;
      try {
        allowed = await canConnect();
      } catch (error) {
        console.error("[realtime] canConnect failed", error);
        allowed = false;
      }
      if (id !== attemptId) return;
      if (!allowed) {
        debug("connect blocked");
        setStatus("blocked");
        retryTimer = setTimeout(() => void connectAttempt(), maxDelayMs);
        return;
      }
    }

    const clientId = `rt-${crypto.randomUUID()}`;
    let created: RealtimeTransport | undefined;
    try {
      created = await createTransport();
      if (id !== attemptId) return;
      transport = created;
      created.onMessage((message) => {
        if (id === attemptId) void route(message);
      });
      created.onConnectionLost((error) => {
        if (id === attemptId) handleConnectionLost(error);
      });
      await created.connect({ url: props.url ?? defaultUrl(), clientId, keepAliveSeconds });
      if (id !== attemptId) return;
      subscribedFilters.clear();
      await applySubscriptions(created);
      if (id !== attemptId) return;
    } catch (error) {
      if (id !== attemptId) return;
      debug("connect failed", error);
      dropTransport(created);
      scheduleRetry();
      return;
    }

    activeTransport = created;
    clearTimeout(stableTimer);
    stableTimer = setTimeout(() => {
      attempt = 0;
    }, stableConnectionMs);
    setStatus("connected");
    scheduleSync();
  }

  function handleConnectionLost(error: { code: number; message: string }): void {
    debug("connection lost", error);
    attemptId++;
    clearTimeout(stableTimer);
    stableTimer = undefined;
    const lost = transport;
    transport = activeTransport = undefined;
    subscribedFilters.clear();
    clearAssemblies();
    dropTransport(lost);
    if (!hasSubscriptions()) {
      setStatus("idle");
      return;
    }
    scheduleRetry();
  }

  function dropTransport(target: RealtimeTransport | undefined): void {
    if (target == null) return;
    if (transport === target) transport = activeTransport = undefined;
    try {
      target.disconnect();
    } catch (error) {
      debug("disconnect failed", error);
    }
  }

  function scheduleRetry(): void {
    setStatus("reconnecting");
    const ceiling = Math.min(maxDelayMs, initialDelayMs * 2 ** attempt);
    const delay = Math.random() * ceiling;
    attempt++;
    debug("retrying in", Math.round(delay), "ms");
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => void connectAttempt(), delay);
  }

  async function route(message: { topic: string; payload: string }): Promise<void> {
    try {
      const parsed = parseTopic({ scope, topic: message.topic });
      if (parsed == null) return;
      const handlers = channels[parsed.channel];
      if (handlers == null) return;
      let chunk: ChunkEnvelope | null;
      try {
        chunk = parseChunk(message.payload);
      } catch (error) {
        if (error instanceof RealtimePayloadError) {
          await dispatch(handlers, { error });
          return;
        }
        throw error;
      }
      if (chunk == null) {
        await dispatch(handlers, parseJson(message.payload));
        return;
      }
      await addChunk({ topic: message.topic, channel: parsed.channel, chunk });
    } catch (error) {
      console.error("[realtime] failed to route message", error);
    }
  }

  async function dispatch(handlers: Iterable<ChannelHandler>, incoming: Incoming): Promise<void> {
    for (const handler of handlers) {
      await handler(incoming);
    }
  }

  async function addChunk(props: {
    readonly topic: string;
    readonly channel: string;
    readonly chunk: ChunkEnvelope;
  }): Promise<void> {
    const { topic, channel, chunk } = props;
    const key = `${topic}\n${chunk.id}`;
    if (settled.has(key)) return;
    let assembly = assemblies.get(key);
    if (assembly == null) {
      if (assemblies.size >= maxAssemblies || pendingBytes() + chunk.len > maxPendingBytes) {
        settle(key);
        await fail(channel, "Too many incomplete chunked messages");
        return;
      }
      assembly = {
        channel,
        total: chunk.total,
        len: chunk.len,
        parts: Array.from<string | undefined>({ length: chunk.total }),
        received: 0,
        bytes: 0,
        timer: setTimeout(() => {
          assemblies.delete(key);
          settle(key);
          void fail(channel, "Chunked message timed out before all chunks arrived");
        }, chunkTimeoutMs),
      };
      assemblies.set(key, assembly);
    }
    if (assembly.total !== chunk.total || assembly.len !== chunk.len) {
      discard(key);
      settle(key);
      await fail(channel, "Chunk total or len does not match earlier chunks of the message");
      return;
    }
    if (assembly.parts[chunk.seq] != null) return;
    assembly.bytes += new TextEncoder().encode(chunk.data).length;
    if (assembly.bytes > assembly.len) {
      discard(key);
      settle(key);
      await fail(channel, "Chunked message data exceeds its announced length");
      return;
    }
    assembly.parts[chunk.seq] = chunk.data;
    assembly.received++;
    if (assembly.received < assembly.total) return;
    discard(key);
    settle(key);
    const body = assembly.parts.join("");
    if (new TextEncoder().encode(body).length !== assembly.len) {
      await fail(channel, "Reassembled chunked message does not match its announced length");
      return;
    }
    const handlers = channels[channel];
    if (handlers != null) await dispatch(handlers, parseJson(body));
  }

  async function fail(channel: string, message: string): Promise<void> {
    const error = new RealtimePayloadError([{ message }]);
    const handlers = channels[channel];
    if (handlers == null || handlers.size === 0) {
      console.error("[realtime] invalid payload", error);
      return;
    }
    await dispatch(handlers, { error });
  }

  function discard(key: string): void {
    clearTimeout(assemblies.get(key)?.timer);
    assemblies.delete(key);
  }

  /** Remembers a completed or failed message so late or redelivered chunks are ignored. */
  function settle(key: string): void {
    clearTimeout(settled.get(key));
    settled.delete(key);
    if (settled.size >= maxSettled) {
      const oldest = settled.keys().next().value;
      if (oldest != null) {
        clearTimeout(settled.get(oldest));
        settled.delete(oldest);
      }
    }
    settled.set(
      key,
      setTimeout(() => settled.delete(key), chunkTimeoutMs),
    );
  }

  function clearAssemblies(): void {
    for (const assembly of assemblies.values()) clearTimeout(assembly.timer);
    assemblies.clear();
    for (const timer of settled.values()) clearTimeout(timer);
    settled.clear();
  }

  function pendingBytes(): number {
    let sum = 0;
    for (const assembly of assemblies.values()) sum += assembly.len;
    return sum;
  }
}

interface Assembly {
  readonly channel: string;
  readonly total: number;
  readonly len: number;
  readonly parts: Array<string | undefined>;
  received: number;
  bytes: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

type Incoming = { readonly value: unknown } | { readonly error: RealtimePayloadError };
type ChannelHandler = (incoming: Incoming) => Promise<void>;

const defaultKeepAliveSeconds = 60;
const minKeepAliveSeconds = 30;
const defaultInactivityTimeoutMs = 30_000;
const defaultInitialDelayMs = 1_000;
const defaultMaxDelayMs = 30_000;
const stableConnectionMs = 60_000;
const syncDebounceMs = 50;
const defaultChunkTimeoutMs = 30_000;
const maxAssemblies = 64;
const maxSettled = 1024;
const maxPendingBytes = 2 * maxChunkedBodyBytes;

function parseJson(payload: string): Incoming {
  try {
    return { value: JSON.parse(payload) };
  } catch {
    return { error: new RealtimePayloadError([{ message: "Payload is not valid JSON" }]) };
  }
}

function defaultUrl(): string {
  return `wss://${globalThis.location.host}/mqtt`;
}

function reportInvalid(props: {
  readonly error: RealtimePayloadError;
  readonly onInvalid: ((error: RealtimePayloadError) => void) | undefined;
}): void {
  if (props.onInvalid == null) {
    console.error("[realtime] invalid payload", props.error);
    return;
  }
  try {
    props.onInvalid(props.error);
  } catch (error) {
    console.error("[realtime] onInvalid failed", error);
  }
}

function debug(...args: ReadonlyArray<unknown>): void {
  console.debug("[realtime]", ...args);
}
