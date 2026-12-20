<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import type { Grain, Tier } from "@beesolve/analytics-processor";

  import { hourKey, parsePeriodKey, tiers } from "#lib/periodKeys.js";

  import PeriodPicker from "#lib/components/periodPicker.svelte";
  import AboutData from "#lib/components/aboutData.svelte";
  import SummaryCard from "@beesolve/dashboard-kit/components/summaryCard.svelte";
  import Tooltip from "#lib/components/tooltip.svelte";
  import type { View } from "#lib/labels.js";
  import { formatPeriodLabel, formatPeriodTick, tierDescription, tierLabel } from "#lib/labels.js";
  import { getOverview } from "#lib/remote/overview.remote.js";

  let { data } = $props();

  const views: Array<{ id: View; label: string }> = [
    { id: "hour", label: "Hourly" },
    { id: "day", label: "Daily" },
    { id: "month", label: "Monthly" },
    { id: "year", label: "Yearly" },
  ];

  function isView(value: string | null): value is View {
    return value != null && ["hour", "day", "month", "year"].includes(value);
  }

  function isTier(value: string | null): value is Tier {
    return value != null && (tiers as ReadonlyArray<string>).includes(value);
  }

  function anchorPeriodKey(view: View): string {
    const key = hourKey(new Date());
    if (view === "hour") return key;
    if (view === "day") return key.slice(0, 10);
    if (view === "month") return key.slice(0, 7);
    return key.slice(0, 4);
  }

  const view = $derived<View>(isView(page.url.searchParams.get("view")) ? (page.url.searchParams.get("view") as View) : "day");

  const tier = $derived<Tier>(isTier(page.url.searchParams.get("tier")) ? (page.url.searchParams.get("tier") as Tier) : "all");

  const anchorKey = $derived(page.url.searchParams.get("anchor") ?? anchorPeriodKey(view));

  const anchorIso = $derived(resolveAnchorIso(view, anchorKey));

  function resolveAnchorIso(currentView: View, key: string): string {
    const start = parsePeriodKey(key);
    if (currentView !== "year") return start.toISOString();
    // A year selection anchors the 120-month window at December of that year
    // (or the current month if it is the current year) so the whole year shows.
    const now = new Date();
    if (start.getUTCFullYear() >= now.getUTCFullYear()) return now.toISOString();
    return new Date(Date.UTC(start.getUTCFullYear(), 11, 1)).toISOString();
  }

  const queryArgs = $derived(
    view === "year"
      ? { grain: "month" as Grain, anchor: anchorIso, years: true, tier }
      : { grain: view, anchor: anchorIso, years: false, tier },
  );

  function updateUrl(next: { view: View; anchor: string; tier: Tier }): void {
    const params = new URLSearchParams(page.url.search);
    params.set("view", next.view);
    params.set("anchor", next.anchor);
    params.set("tier", next.tier);
    void goto(`${page.url.pathname}?${params.toString()}`, { reset: false });
  }

  function selectView(nextView: View): void {
    updateUrl({ view: nextView, anchor: anchorPeriodKey(nextView), tier });
  }

  function selectAnchor(nextAnchor: string): void {
    updateUrl({ view, anchor: nextAnchor, tier });
  }

  function selectTier(nextTier: Tier): void {
    updateUrl({ view, anchor: anchorKey, tier: nextTier });
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let value = bytes / 1024;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value = value / 1024;
      unitIndex += 1;
    }
    return `${value.toFixed(1)} ${units[unitIndex]}`;
  }

  function isOlderThanRetention(endKey: string): boolean {
    const end = parsePeriodKey(endKey);
    const cutoff = Date.now() - data.hourlyRetentionDays * 24 * 60 * 60 * 1000;
    return end.getTime() < cutoff;
  }
</script>

<div class="cluster page-head">
  <h1>Overview</h1>
  <AboutData
    processingLagHours={data.processingLagHours}
    hourlyRetentionDays={data.hourlyRetentionDays}
  />
</div>

<div class="controls-panel">
  <div class="control-field">
    <span class="control-label">
      Granularity
      <Tooltip text="How finely time is bucketed. Hourly shows each hour; Daily, Monthly and Yearly roll traffic up into larger periods.">
        <span class="info-dot" aria-hidden="true">?</span>
      </Tooltip>
    </span>
    <div class="cluster chip-group" role="group" aria-label="Granularity">
      {#each views as viewOption (viewOption.id)}
        <button
          type="button"
          class="chip"
          aria-pressed={view === viewOption.id}
          onclick={() => selectView(viewOption.id)}
        >
          {viewOption.label}
        </button>
      {/each}
    </div>
  </div>

  <div class="control-field">
    <span class="control-label">
      Traffic
      <Tooltip text="Which requests are counted. All = every logged request; Real = genuine HTML page views; Sitemap = pages declared in your sitemap.">
        <span class="info-dot" aria-hidden="true">?</span>
      </Tooltip>
    </span>
    <div class="cluster chip-group" role="group" aria-label="Traffic tier">
      {#each tiers as tierOption (tierOption)}
        <button
          type="button"
          class="chip"
          aria-pressed={tier === tierOption}
          onclick={() => selectTier(tierOption)}
        >
          {tierLabel(tierOption)}
        </button>
      {/each}
    </div>
  </div>

  <div class="control-field period-field">
    <span class="control-label">Period</span>
    <PeriodPicker {view} value={anchorKey} startKey={data.startKey} onchange={selectAnchor} />
  </div>
</div>

<p class="tier-caption">{tierDescription(tier)}</p>

<svelte:boundary>
  {#snippet pending()}
    <p>Loading analytics…</p>
  {/snippet}

  {@const result = await getOverview(queryArgs)}
  {@const totals = {
    hits: result.series.reduce((sum, bucket) => sum + bucket.hits, 0),
    success: result.series.reduce((sum, bucket) => sum + bucket.success, 0),
    errors: result.series.reduce((sum, bucket) => sum + bucket.errors, 0),
    bytesSent: result.series.reduce((sum, bucket) => sum + bucket.bytesSent, 0),
    cacheHits: result.series.reduce((sum, bucket) => sum + bucket.cacheHits, 0),
    cacheMisses: result.series.reduce((sum, bucket) => sum + bucket.cacheMisses, 0),
    cacheErrors: result.series.reduce((sum, bucket) => sum + bucket.cacheErrors, 0),
  }}
  {@const cacheTotal = totals.cacheHits + totals.cacheMisses + totals.cacheErrors}
  {@const cacheHitRatio =
    cacheTotal === 0 ? "—" : `${((totals.cacheHits / cacheTotal) * 100).toFixed(1)}%`}
  {@const showUniques = view === "day" || view === "month"}
  {@const chartBuckets =
    result.yearSeries != null
      ? result.yearSeries.map((yearBucket) => ({
          key: yearBucket.year,
          tick: yearBucket.year,
          label: yearBucket.year,
          hits: yearBucket.hits,
          state: yearBucket.state,
          uniqueVisitors: undefined as number | undefined,
        }))
      : result.series.map((bucket) => ({
          key: bucket.timeKey,
          tick: formatPeriodTick({ view, periodKey: bucket.timeKey }),
          label: formatPeriodLabel({ view, periodKey: bucket.timeKey }),
          hits: bucket.hits,
          state: bucket.state,
          uniqueVisitors: bucket.uniqueVisitors,
        }))}
  {@const maxHits = Math.max(...chartBuckets.map((bucket) => bucket.hits), 1)}
  {@const hasPartial = chartBuckets.some((bucket) => bucket.state === "partial")}
  {@const hasPending = chartBuckets.some((bucket) => bucket.state === "pending")}

  <p class="window-range">
    Showing {formatPeriodLabel({ view, periodKey: result.startKey })} —
    {formatPeriodLabel({ view, periodKey: result.endKey })}
    <span class="data-lag">· data is ~{data.processingLagHours}h delayed</span>
  </p>
  {#if view === "hour" && isOlderThanRetention(result.endKey)}
    <p class="retention-hint">
      Hourly data is only retained for the last {data.hourlyRetentionDays} days - older periods are
      best viewed at daily or monthly grain.
    </p>
  {/if}

  <div class="layout-card summary-cards">
    <SummaryCard label="Hits" value={totals.hits.toLocaleString()} />
    <SummaryCard label="Success (2xx/3xx)" value={totals.success.toLocaleString()} />
    <SummaryCard label="Errors" value={totals.errors.toLocaleString()} />
    <SummaryCard label="Bytes Sent" value={formatBytes(totals.bytesSent)} />
  </div>

  <section class="cache-section">
    <h2>Cache</h2>
    <div class="layout-card summary-cards">
      <SummaryCard label="Hit ratio" value={cacheHitRatio} />
      <SummaryCard label="Hits" value={totals.cacheHits.toLocaleString()} />
      <SummaryCard label="Misses" value={totals.cacheMisses.toLocaleString()} />
      <SummaryCard label="Errors" value={totals.cacheErrors.toLocaleString()} />
    </div>
  </section>

  {#if chartBuckets.length === 0}
    <p>No data in this window.</p>
  {:else}
    <section class="chart-section">
      <h2>Hits per {result.years ? "year" : view}</h2>
      <svg class="pattern-defs" aria-hidden="true" focusable="false">
        <defs>
          <pattern id="analytics-partial" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect class="stripe-solid" width="8" height="4" />
            <rect class="stripe-faded" y="4" width="8" height="4" />
          </pattern>
          <pattern id="analytics-pending" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect class="stripe-ghost" width="8" height="4" />
          </pattern>
        </defs>
      </svg>
      <div class="analytics-bars" role="img" aria-label="Hits per bucket">
        {#each chartBuckets as bucket (bucket.key)}
          {@const barPct = bucket.state === "pending" ? 100 : (bucket.hits / maxHits) * 100}
          <div class="analytics-bars-col tooltip">
            <span class="tip">{bucket.label}: {bucket.hits.toLocaleString()} hits{showUniques && bucket.uniqueVisitors != null ? ` · ~${bucket.uniqueVisitors.toLocaleString()} unique visitors` : ""}{bucket.state === "partial" ? " (in progress — not final)" : bucket.state === "pending" ? " (awaiting processing)" : ""}</span>
            <svg class="analytics-bars-plot" aria-hidden="true">
              <rect
                class="analytics-bars-fill"
                class:is-partial={bucket.state === "partial"}
                class:is-pending={bucket.state === "pending"}
                x="0"
                y="{100 - barPct}%"
                width="100%"
                height="{barPct}%"
              />
            </svg>
            <span class="analytics-bars-label">{bucket.tick}</span>
          </div>
        {/each}
      </div>
      {#if showUniques}
        <p class="uniques-caption">Unique visitors are approximate (per-period, not summable).</p>
      {/if}
      {#if hasPartial || hasPending}
        <ul class="chart-legend" aria-label="Bucket states">
          <li><span class="legend-swatch is-sealed"></span> Final</li>
          {#if hasPartial}
            <li><span class="legend-swatch is-partial"></span> In progress (not final)</li>
          {/if}
          {#if hasPending}
            <li><span class="legend-swatch is-pending"></span> Awaiting processing</li>
          {/if}
        </ul>
      {/if}
    </section>
  {/if}
</svelte:boundary>

<style>
  h2 {
    font-size: 1.15rem;
    margin: 0 0 0.75rem;
  }

  .tier-caption {
    margin: 0 0 var(--vs-base);
    color: var(--fg-5);
    font-size: 0.75rem;
  }

  .window-range {
    margin: 0 0 var(--vs-base);
    font-variant-numeric: tabular-nums;
    color: var(--fg-7);
    font-size: 0.8125rem;
  }

  .data-lag {
    color: var(--fg-5);
  }

  .retention-hint {
    margin: 0 0 var(--vs-base);
    color: var(--fg-5);
    font-size: 0.75rem;
  }

  .summary-cards {
    --min-card-width: 11rem;
    --gap: var(--vs-base);
    margin-bottom: var(--vs-l);
  }

  .cache-section {
    margin-bottom: var(--vs-l);
  }

  .cache-section .summary-cards {
    --min-card-width: 10rem;
  }

  .pattern-defs {
    position: absolute;
    width: 0;
    height: 0;
  }

  .stripe-solid {
    fill: var(--primary);
  }

  .stripe-faded {
    fill: color-mix(in oklab, var(--primary) 55%, var(--bg));
  }

  .stripe-ghost {
    fill: var(--fg-1);
  }

  .uniques-caption {
    margin: var(--vs-s) 0 0;
    color: var(--fg-5);
    font-size: 0.75rem;
  }

  .chart-section {
    margin-bottom: var(--vs-l);
  }

  /* Hand-rolled bar chart — graffiti has no chart primitive. Built on graffiti
     design tokens with a non-colliding class prefix (`analytics-bars`). */
  .analytics-bars {
    display: flex;
    align-items: flex-end;
    gap: var(--vs-xs, 0.25rem);
    height: 16rem;
    padding: var(--pad-m);
    border: var(--border-1);
    border-radius: var(--br-m);
    background: var(--surface, var(--bg));
    overflow-x: auto;
  }

  .analytics-bars-col {
    flex: 1 0 1.5rem;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    height: 100%;
    min-width: 1.5rem;
  }

  .analytics-bars-plot {
    flex: 1;
    width: 100%;
    min-height: 0;
    border-bottom: 2px solid var(--primary);
  }

  .analytics-bars-fill {
    fill: var(--primary);
    rx: var(--br-s);
  }

  .analytics-bars-fill.is-partial {
    fill: url(#analytics-partial);
  }

  .analytics-bars-fill.is-pending {
    fill: url(#analytics-pending);
    stroke: var(--fg-2);
    stroke-dasharray: 4 3;
    opacity: 0.7;
  }

  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--vs-base);
    margin: var(--vs-s) 0 0;
    padding: 0;
    list-style: none;
    font-size: 0.75rem;
    color: var(--fg-7);
  }

  .chart-legend li {
    display: flex;
    align-items: center;
    gap: var(--vs-xs, 0.25rem);
  }

  .legend-swatch {
    display: inline-block;
    width: 0.85rem;
    height: 0.85rem;
    border-radius: var(--br-s);
  }

  .legend-swatch.is-sealed {
    background: var(--primary);
  }

  .legend-swatch.is-partial {
    background-image: repeating-linear-gradient(
      -45deg,
      var(--primary) 0,
      var(--primary) 3px,
      color-mix(in oklab, var(--primary) 55%, var(--bg)) 3px,
      color-mix(in oklab, var(--primary) 55%, var(--bg)) 6px
    );
  }

  .legend-swatch.is-pending {
    background: repeating-linear-gradient(
      -45deg,
      var(--fg-1) 0,
      var(--fg-1) 3px,
      transparent 3px,
      transparent 6px
    );
    border: 1px dashed var(--fg-2);
  }

  .analytics-bars-label {
    margin-top: var(--vs-xs, 0.25rem);
    font-size: 0.65rem;
    color: var(--fg-5);
    white-space: nowrap;
    transform: rotate(-45deg);
    transform-origin: center;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
