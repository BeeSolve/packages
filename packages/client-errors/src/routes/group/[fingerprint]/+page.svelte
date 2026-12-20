<script lang="ts">
  import { page } from "$app/state";
  import SummaryCard from "@beesolve/dashboard-kit/components/summaryCard.svelte";

  import StatusTag from "#lib/components/statusTag.svelte";
  import { errorStatuses, statusLabels, type ErrorStatus } from "#lib/errorGroups.js";
  import { detail, setStatus } from "#lib/remote/errors.remote.js";

  const fingerprint = $derived(page.params.fingerprint ?? "");
  let failure = $state<string | null>(null);

  async function changeStatus(status: ErrorStatus): Promise<void> {
    failure = null;
    try {
      await setStatus({ fingerprint, status });
      await detail({ fingerprint }).refresh();
    } catch (thrown) {
      failure = thrown instanceof Error ? thrown.message : "Could not change the status";
    }
  }

  function formatTime(iso: string): string {
    return new Date(iso).toLocaleString();
  }
</script>

<nav class="breadcrumbs" aria-label="Breadcrumb">
  <ul>
    <li><a href="/">Errors</a></li>
    <li aria-current="page"><code>{fingerprint}</code></li>
  </ul>
</nav>

<svelte:boundary>
  {#snippet pending()}
    <p>Loading error…</p>
  {/snippet}

  {@const result = await detail({ fingerprint })}

  <h1>{result.group.message || "(no message)"}</h1>

  <div class="stack">
    <section class="card">
      <header class="cluster head">
        <h2>Status</h2>
        <StatusTag status={result.group.status} regressed={result.group.regressed} />
      </header>

      <div class="cluster controls" role="group" aria-label="Change status">
        {#each errorStatuses as status (status)}
          <button
            type="button"
            class="chip"
            aria-pressed={result.group.status === status && !result.group.regressed}
            onclick={() => changeStatus(status)}
          >
            {statusLabels[status]}
          </button>
        {/each}
      </div>

      {#if failure != null}
        <p class="error">{failure}</p>
      {/if}

      {#if result.group.changedBy != null && result.group.changedAt != null}
        <p class="meta">
          Changed by {result.group.changedBy} on {formatTime(result.group.changedAt)}
        </p>
      {/if}
      {#if result.group.regressed}
        <p class="meta">Resolved, but it occurred again since.</p>
      {/if}
    </section>

    <section class="layout-card">
      <SummaryCard label="Occurrences" value={result.group.count.toLocaleString()} />
      <SummaryCard label="Users" value={result.group.userCount.toLocaleString()} />
      <SummaryCard label="First seen" value={formatTime(result.group.firstSeen)} />
      <SummaryCard label="Last seen" value={formatTime(result.group.lastSeen)} />
    </section>

    <section class="card">
      <header>
        <h2>Latest occurrences</h2>
      </header>

      {#each result.occurrences as occurrence (occurrence.at + occurrence.userId)}
        <article class="occurrence">
          <p class="meta">{formatTime(occurrence.at)} · {occurrence.source}</p>
          <dl>
            <dt>URL</dt>
            <dd>{occurrence.url}</dd>
            <dt>User agent</dt>
            <dd>{occurrence.userAgent}</dd>
            {#if occurrence.country != null}
              <dt>Country</dt>
              <dd>{occurrence.country}</dd>
            {/if}
            {#if occurrence.release != null}
              <dt>Release</dt>
              <dd>{occurrence.release}</dd>
            {/if}
            <dt>Host user</dt>
            <dd>{occurrence.userId}</dd>
          </dl>
          {#if occurrence.stack != null}
            <pre><code>{occurrence.stack}</code></pre>
          {/if}
        </article>
      {/each}
    </section>
  </div>
</svelte:boundary>

<style>
  .layout-card {
    --min-card-width: 11rem;
    --gap: var(--vs-base);
  }

  .head,
  .controls {
    align-items: center;
    gap: var(--vs-s);
  }

  .head h2 {
    margin: 0;
  }

  .controls {
    margin-block: var(--vs-base);
  }

  .meta {
    color: var(--fg-5);
    font-size: 0.875rem;
  }

  .occurrence + .occurrence {
    border-block-start: var(--border-1);
    padding-block-start: var(--vs-base);
    margin-block-start: var(--vs-base);
  }

  dd {
    margin: 0 0 var(--vs-s);
    overflow-wrap: anywhere;
  }

  pre {
    overflow-x: auto;
    font-size: 0.8rem;
  }
</style>
