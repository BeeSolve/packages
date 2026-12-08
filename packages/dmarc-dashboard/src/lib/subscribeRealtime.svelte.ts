import { createRealtimeClient, type RealtimeClient } from "@beesolve/realtime-client";
import type { Channel } from "@beesolve/realtime-core";
import type { StandardSchemaV1 } from "@standard-schema/spec";

let shared: { readonly scope: string; readonly client: RealtimeClient } | undefined;

/**
 * Subscribes to a realtime channel for the lifetime of the calling component. Call it during
 * component initialization. Does nothing while `scope` returns `null` or `undefined`. All
 * subscriptions share one connection, which closes shortly after the last one is removed.
 * Messages are best effort, so `onReconnect` runs when the connection comes back after a drop
 * and lets the caller re-read its data.
 */
export function subscribeRealtime<TSchema extends StandardSchemaV1>(props: {
  readonly scope: () => string | null | undefined;
  readonly channel: Channel<string, TSchema>;
  readonly onMessage: (payload: StandardSchemaV1.InferOutput<TSchema>) => void;
  readonly onReconnect?: () => void;
}): void {
  $effect(() => {
    const scope = props.scope();
    if (scope == null) return;

    if (shared?.scope !== scope) shared = { scope, client: createRealtimeClient({ scope }) };
    const { client } = shared;
    let hasConnected = false;

    const unsubscribe = client.subscribe(props.channel, props.onMessage);
    const stopStatus = client.onStatus((status) => {
      if (status !== "connected") return;
      if (hasConnected) props.onReconnect?.();
      hasConnected = true;
    });

    return () => {
      unsubscribe();
      stopStatus();
    };
  });
}
