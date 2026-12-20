<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import SummaryCard from "@beesolve/dashboard-kit/components/summaryCard.svelte";

  import StatusTag from "#lib/components/statusTag.svelte";
  import { inTab, statusLabels, statusTabs, type StatusTab } from "#lib/errorGroups.js";
  import { list } from "#lib/remote/errors.remote.js";

  const tabLabels: Record<StatusTab, string> = {
    active: "Active",
    ...statusLabels,
  };

  const requestedHours = $derived.by(() => {
    const raw = Number(page.url.searchParams.get("hours"));
    return Number.isFinite(raw) && raw > 0 ? raw : undefined;
  });

  function windowLabel(hours: number): string {
    if (hours === 24) return "24 hours";
    return `${hours / 24} days`;
  }

  function selectWindow(hours: number): void {
    void goto(`?hours=${hours}`);
  }

  function formatTime(iso: string): string {
    return new Date(iso).toLocaleString();
  }

</script>

<h1>Errors</h1>

<svelte:boundary>
  {#snippet pending()}
    <p>Loading errors…</p>
  {/snippet}

  {@const result = await list({ hours: requestedHours })}

  <div class="cluster range" role="group" aria-label="Time range">
    {#each result.windows as hours (hours)}
      <button
        type="button"
        class="chip"
        aria-pressed={result.hours === hours}
        onclick={() => selectWindow(hours)}
      >
        {windowLabel(hours)}
      </button>
    {/each}
  </div>

  <div class="layout-card">
    <SummaryCard label="Open" value={result.summary.open.toLocaleString()} flagged={result.summary.open > 0} />
    <SummaryCard label="In progress" value={result.summary.inProgress.toLocaleString()} />
    <SummaryCard label="Occurrences" value={result.summary.occurrences.toLocaleString()} />
    <SummaryCard label="Distinct users" value={result.summary.users.toLocaleString()} />
  </div>

  <div class="tabs boxed">
    {#each statusTabs as tab (tab)}
      {@const groups = result.groups.filter((group) => inTab({ status: group.status, tab }))}
      <details name="status" open={tab === "active"}>
        <summary>{tabLabels[tab]} ({result.counts[tab]})</summary>
        {#if groups.length === 0}
          <p>No errors.</p>
        {:else}
          <div class="table">
            <table>
              <thead>
                <tr>
                  <th>Error</th>
                  <th>Status</th>
                  <th>Occurrences</th>
                  <th>Users</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {#each groups as group (group.fingerprint)}
                  <tr>
                    <td>
                      <a href="/group/{group.fingerprint}">{group.message || "(no message)"}</a>
                      <small>{group.source}</small>
                    </td>
                    <td><StatusTag status={group.status} regressed={group.regressed} /></td>
                    <td>{group.count.toLocaleString()}</td>
                    <td>{group.userCount.toLocaleString()}</td>
                    <td>{formatTime(group.lastSeen)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </details>
    {/each}
  </div>
</svelte:boundary>

<style>
  .range {
    gap: var(--vs-s);
    margin-block-end: var(--vs-base);
  }

  .layout-card {
    --min-card-width: 11rem;
    --gap: var(--vs-base);
    margin-block-end: var(--vs-l);
  }

  .tabs {
    --tab-count: 5;
  }

  .tabs details:nth-of-type(1) {
    --n: 1;
  }

  .tabs details:nth-of-type(2) {
    --n: 2;
  }

  .tabs details:nth-of-type(3) {
    --n: 3;
  }

  .tabs details:nth-of-type(4) {
    --n: 4;
  }

  .tabs details:nth-of-type(5) {
    --n: 5;
  }

  small {
    display: block;
    color: var(--fg-5);
  }
</style>
