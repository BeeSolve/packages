<script lang="ts">
  import SummaryCard from "@beesolve/dashboard-kit/components/summaryCard.svelte";
  import { listStats } from "#lib/remote/stats.remote.js";
</script>

<h1>Processing Stats</h1>

<svelte:boundary>
  {#snippet pending()}
    <p>Loading stats…</p>
  {/snippet}

  {@const data = await listStats()}
  {@const maxDaily = Math.max(
    ...data.stats.map((day) => day.processed + day.manualUpload + day.totalRejected),
    1,
  )}

  <p class="subtitle">
    Last 30 days ({data.dateRange.startDate} — {data.dateRange.endDate})
  </p>

  <div class="layout-card summary-cards">
    <SummaryCard label="Processed" value={data.totals.processed.toLocaleString()} />
    <SummaryCard label="Manual Uploads" value={data.totals.manualUpload.toLocaleString()} />
    <SummaryCard label="Total Rejected" value={data.totals.totalRejected.toLocaleString()} />
    <SummaryCard
      label="Auth Rejected"
      value={data.totals.authRejected.toLocaleString()}
    />
    <SummaryCard
      label="Spam Rejected"
      value={data.totals.spamRejected.toLocaleString()}
    />
    <SummaryCard
      label="Virus Rejected"
      value={data.totals.virusRejected.toLocaleString()}
    />
  </div>

  {#if data.stats.length === 0}
    <p>No processing stats recorded yet.</p>
  {:else}
    <section class="section">
      <h2>Daily Breakdown</h2>
      <div class="table">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th class="num">Processed</th>
              <th class="num">Manual</th>
              <th class="num">Auth Rejected</th>
              <th class="num">Spam</th>
              <th class="num">Virus</th>
              <th>Volume</th>
            </tr>
          </thead>
          <tbody>
            {#each data.stats as day}
              {@const total = day.processed + day.manualUpload + day.totalRejected}
              {@const processedPct = total > 0 ? ((day.processed + day.manualUpload) / maxDaily) * 100 : 0}
              {@const rejectedPct = total > 0 ? (day.totalRejected / maxDaily) * 100 : 0}
              {@const highRejection = day.totalRejected > day.processed + day.manualUpload}
              <tr class:row-warn={highRejection}>
                <td class="date">{day.date}</td>
                <td class="num">{day.processed.toLocaleString()}</td>
                <td class="num">{day.manualUpload > 0 ? day.manualUpload.toLocaleString() : "—"}</td>
                <td class="num reject">{day.authRejected > 0 ? day.authRejected.toLocaleString() : "—"}</td>
                <td class="num reject">{day.spamRejected > 0 ? day.spamRejected.toLocaleString() : "—"}</td>
                <td class="num reject">{day.virusRejected > 0 ? day.virusRejected.toLocaleString() : "—"}</td>
                <td class="bar-cell">
                  <div class="bar-container">
                    <svg viewBox="0 0 100 1" preserveAspectRatio="none" aria-hidden="true">
                      <rect class="bar-pass" x="0" y="0" width={processedPct} height="1" />
                      <rect class="bar-fail" x={processedPct} y="0" width={rejectedPct} height="1" />
                    </svg>
                  </div>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>

    <section class="legend">
      <span class="legend-item"><span class="legend-swatch swatch-pass"></span> Processed</span>
      <span class="legend-item"><span class="legend-swatch swatch-fail"></span> Rejected</span>
    </section>
  {/if}
</svelte:boundary>

<style>
  h1 {
    font-size: 1.5rem;
    margin: 0 0 0.25rem;
  }

  h2 {
    font-size: 1.15rem;
    margin: 0 0 0.75rem;
  }

  .subtitle {
    font-size: 0.875rem;
    color: var(--fg-7);
    margin: 0 0 1.5rem;
  }

  .summary-cards {
    --min-card-width: 11rem;
    --gap: var(--vs-base);
    margin-bottom: var(--vs-l);
  }

  .section {
    margin-bottom: var(--vs-l);
  }

  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .date {
    white-space: nowrap;
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
    font-size: 0.85rem;
  }

  .reject {
    color: var(--error);
  }

  /* Gap: full-row tint — no graffiti row-status utility. */
  .row-warn td {
    background: color-mix(in oklab, var(--warning) 16%, var(--bg));
  }

  /* Gap: inline stacked bar chart — graffiti has no chart primitive. */
  .bar-cell {
    width: 200px;
    min-width: 120px;
  }

  .bar-container {
    height: 1rem;
    border-radius: var(--br-s);
    overflow: hidden;
    background: var(--fg-05);
  }

  .bar-container svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .bar-pass {
    fill: var(--success);
    opacity: 0.7;
  }

  .bar-fail {
    fill: var(--error);
    opacity: 0.7;
  }

  .legend {
    display: flex;
    gap: 1.5rem;
    font-size: 0.8rem;
    color: var(--fg-7);
  }

  .legend-item {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }

  .legend-swatch {
    display: inline-block;
    width: 0.75rem;
    height: 0.75rem;
    border-radius: var(--br-s);
  }

  .swatch-pass {
    background: var(--success);
    opacity: 0.7;
  }

  .swatch-fail {
    background: var(--error);
    opacity: 0.7;
  }
</style>
