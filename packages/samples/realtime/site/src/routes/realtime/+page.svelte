<script lang="ts">
  import type { RealtimeStatus } from "@beesolve/realtime-client";
  import { createRealtimeClient } from "@beesolve/realtime-client";

  import { announcement, notification, realtimeScope } from "../../lib/channels.ts";

  let { data } = $props();

  interface LogEntry {
    readonly id: number;
    readonly kind: "message" | "invalid" | "connected";
    readonly text: string;
  }

  const targets = [
    { target: "me", label: "Publish to me" },
    { target: "broadcast", label: "Publish to everyone" },
    { target: "other", label: "Publish to another user" },
    { target: "invalid", label: "Publish invalid payload" },
  ] as const;

  const statusColors: Record<RealtimeStatus, string> = {
    idle: "var(--fg-5)",
    connecting: "var(--warning)",
    connected: "var(--success)",
    reconnecting: "var(--warning)",
    blocked: "var(--danger)",
  };

  let status = $state<RealtimeStatus>("idle");
  let entries = $state<Array<LogEntry>>([]);
  let nextId = 0;

  function add(kind: LogEntry["kind"], text: string) {
    entries = [{ id: nextId++, kind, text }, ...entries];
  }

  async function publish(target: string) {
    await fetch("/realtime/publish", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target }),
    });
  }

  $effect(() => {
    const client = createRealtimeClient({
      scope: realtimeScope,
      canConnect: () => document.cookie.split("; ").includes("aSID=1"),
    });
    const stopStatus = client.onStatus((next) => {
      if (next === "connected") add("connected", "connected");
      status = next;
    });
    const stopNotification = client.subscribe(
      notification,
      (payload) => add("message", `notification: ${payload.title} - ${payload.body}`),
      { onInvalid: (error) => add("invalid", `invalid notification: ${error.message}`) },
    );
    const stopAnnouncement = client.subscribe(
      announcement,
      (payload) => add("message", `announcement: ${payload.message}`),
      { onInvalid: (error) => add("invalid", `invalid announcement: ${error.message}`) },
    );
    return () => {
      stopStatus();
      stopNotification();
      stopAnnouncement();
      client.disconnect();
    };
  });
</script>

<h1>Realtime</h1>

<div class="cluster">
  <span class="tag" id="status" style:--tag-color={statusColors[status]}>{status}</span>
  <small>user: {data.userId}</small>
</div>

<div class="cluster">
  {#each targets as item (item.target)}
    <button id={`publish-${item.target}`} onclick={() => publish(item.target)}>
      {item.label}
    </button>
  {/each}
</div>

<div class="stack" id="log">
  {#each entries as entry (entry.id)}
    <div class="card">{entry.text}</div>
  {:else}
    <div class="callout">No messages yet.</div>
  {/each}
</div>
