<script lang="ts">
  import { page } from "$app/state";

  import SummaryCard from "@beesolve/dashboard-kit/components/summaryCard.svelte";
  import { jobRunChanged } from "@beesolve/dmarc-consumer/realtime";

  import Calendar from "#lib/components/calendar.svelte";
  import LastRunStatus from "#lib/components/lastRunStatus.svelte";
  import { ipOrigin } from "#lib/ipOrigin.js";
  import { getDomainOverview, refreshDomain } from "#lib/remote/domains.remote.js";
  import { subscribeRealtime } from "#lib/subscribeRealtime.svelte.js";
  import { encodeReportKey } from "#lib/reportKey.js";

  const domain = $derived(page.params.domain ?? "");
  const cursor = $derived(page.url.searchParams.get("cursor") ?? undefined);
  const dateParam = $derived(page.url.searchParams.get("date") ?? undefined);
  const monthParam = $derived(page.url.searchParams.get("month") ?? undefined);

  let confirmIntent = $state<null | "refresh-dns" | "refresh-ips">(null);
  let confirmDialog = $state<HTMLDialogElement | null>(null);

  const refreshActions = {
    "refresh-dns": {
      label: "Refresh DNS",
      inline: "Re-check SPF, DMARC and DKIM DNS records.",
      description:
        "Re-read this domain's SPF, DMARC and DKIM DNS records so the setup findings reflect the current published configuration.",
    },
    "refresh-ips": {
      label: "Refresh IP details",
      inline: "Look up operator and country for source IPs.",
      description:
        "Look up the network operator (ASN / organisation) and country for this domain's source IPs, so the source IP table shows who is really sending. It also rebuilds the DKIM selectors to check from the stored reports.",
    },
  } as const;

  const confirmAction = $derived(confirmIntent == null ? null : refreshActions[confirmIntent]);

  function openConfirm(intent: "refresh-dns" | "refresh-ips"): void {
    confirmIntent = intent;
  }

  function closeConfirm(): void {
    confirmIntent = null;
  }

  async function refreshOverview(): Promise<void> {
    await getDomainOverview({ domain, cursor, date: dateParam, month: monthParam }).refresh();
  }

  const enhancedRefresh = refreshDomain.enhance(async ({ submit }) => {
    closeConfirm();
    await submit();
    await refreshOverview();
  });

  subscribeRealtime({
    scope: () => page.data.realtimeScope,
    channel: jobRunChanged,
    onMessage: () => void refreshOverview(),
    onReconnect: () => void refreshOverview(),
  });

  $effect(() => {
    const element = confirmDialog;
    if (element == null) return;
    if (confirmIntent != null && !element.open) {
      element.showModal();
    } else if (confirmIntent == null && element.open) {
      element.close();
    }
  });

  function formatDateTime(iso: string | null | undefined): string {
    if (iso == null) return "—";
    return new Date(iso).toLocaleString();
  }

  const formResult = $derived.by(() => {
    const result = refreshDomain.result;
    if (result == null) return null;
    return { intent: result.intent, started: result.started };
  });

  const refreshIssues = $derived(refreshDomain.fields.allIssues());

  const verdictLabels: Record<string, string> = {
    legitimate: "Legitimate",
    forwarded: "Forwarded",
    spoofing: "Likely spoofing",
    suspicious: "Suspicious",
  };

  function verdictLabel(verdict: string): string {
    return verdictLabels[verdict] ?? verdict;
  }

  function formatDate(timestamp: number): string {
    return new Date(timestamp * 1000).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  function reportHref(report: { dateRangeBegin: number; orgName: string; reportId: string }): string {
    const key = encodeReportKey({
      timestamp: report.dateRangeBegin,
      orgName: report.orgName,
      reportId: report.reportId,
    });
    return `/domains/${domain}/reports/${key}`;
  }
</script>

<svelte:boundary>
  {#snippet pending()}
    <p>Loading domain…</p>
  {/snippet}

  {@const data = await getDomainOverview({ domain, cursor, date: dateParam, month: monthParam })}
  {@const dkimFoundCount = (data.dns?.dkimSelectors ?? []).filter((selector) => selector.found).length}
  {@const passRate =
    data.aggregate.totalMessages > 0
      ? Math.round((data.aggregate.totalPass / data.aggregate.totalMessages) * 100)
      : 0}

  <header class="domain-header">
  <div class="domain-header-main">
    <nav class="breadcrumbs">
      <ul>
        <li><a href="/">Domains</a></li>
        <li aria-current="page">{data.domain}</li>
      </ul>
    </nav>
    <h1>{data.domain}</h1>
  </div>

  <div class="dropdown end domain-actions">
    <button
      type="button"
      class="button ghost icon actions-trigger"
      popovertarget="domain-actions-menu"
      aria-label="Domain actions"
    >
      &vellip;
    </button>
    <div class="dropdown-menu" popover id="domain-actions-menu">
      <button
        type="button"
        class="action-item"
        aria-disabled={!data.dnsRefreshStatus.canRun}
        onclick={() => {
          if (!data.dnsRefreshStatus.canRun) return;
          openConfirm("refresh-dns");
        }}
      >
        <span class="action-label">{refreshActions["refresh-dns"].label}</span>
        <span class="action-inline">{refreshActions["refresh-dns"].inline}</span>
        {#if data.dnsRefreshStatus.lastRun != null}
          <LastRunStatus
            lastRun={data.dnsRefreshStatus.lastRun}
            count={data.dnsRefreshStatus.lastRun.selectorsChecked}
            unit="selectors"
          />
        {/if}
      </button>
      <button
        type="button"
        class="action-item"
        aria-disabled={!data.ipBackfillStatus.canRun}
        onclick={() => {
          if (!data.ipBackfillStatus.canRun) return;
          openConfirm("refresh-ips");
        }}
      >
        <span class="action-label">{refreshActions["refresh-ips"].label}</span>
        <span class="action-inline">{refreshActions["refresh-ips"].inline}</span>
        {#if data.ipBackfillStatus.lastRun != null}
          <LastRunStatus
            lastRun={data.ipBackfillStatus.lastRun}
            count={data.ipBackfillStatus.lastRun.ipsEnriched}
            unit="IPs"
          />
        {/if}
      </button>
    </div>
  </div>
</header>

<dialog bind:this={confirmDialog} class="confirm-dialog" onclose={closeConfirm} aria-label="Confirm action">
  {#if confirmAction != null}
    <h2>{confirmAction.label}</h2>
    <p class="confirm-description">{confirmAction.description}</p>
    <div class="confirm-actions">
      <button type="button" class="button ghost" onclick={closeConfirm}>Cancel</button>
      <form {...enhancedRefresh}>
        <input {...refreshDomain.fields.domain.as("hidden", domain)} />
        <input {...refreshDomain.fields.intent.as("hidden", confirmIntent ?? "refresh-dns")} />
        <button type="submit" class="button">Proceed</button>
      </form>
    </div>
  {/if}
</dialog>

{#each refreshIssues ?? [] as issue (issue.message)}
  <p class="error">{issue.message}</p>
{/each}

<section class="card setup-health">
  <div class="setup-head">
    <h2>Setup health</h2>
    <div class="dns-summary">
      {#if data.dns == null}
        <span class="dns-note">DNS not checked yet</span>
        <button
          type="button"
          class="button ghost small dns-check-inline"
          aria-disabled={!data.dnsRefreshStatus.canRun}
          onclick={() => {
            if (!data.dnsRefreshStatus.canRun) return;
            openConfirm("refresh-dns");
          }}
        >
          Check DNS
        </button>
      {:else}
        <span class="dns-metric">DMARC <code>p={data.dns.dmarc?.policy ?? "—"}</code></span>
        {#if data.dns.dmarc?.pct != null}
          <span class="dns-metric">pct <code>{data.dns.dmarc.pct}</code></span>
        {/if}
        <span class="dns-metric">SPF <code>{data.dns.spf?.all ?? "—"}</code></span>
        <span class="dns-metric">DKIM <code>{dkimFoundCount}</code> found</span>
        <span class="dns-checked">Last checked {formatDateTime(data.dns.fetchedAt)}</span>
      {/if}
    </div>
  </div>

  {#if formResult?.intent === "refresh-dns" && formResult.started}
    <div class="callout fill notice">
      Refreshing DNS for {data.domain}. This runs in the background.
    </div>
  {/if}

  {#if data.advisory.length === 0}
    <p class="advisory-ok">No setup issues detected.</p>
  {:else}
    <ul class="advisory-list">
      {#each data.advisory as finding (finding.id)}
        <li class="advisory-row severity-{finding.severity}">
          <span class="tag advisory-chip">{finding.severity}</span>
          <span class="advisory-text">
            <strong>{finding.title}</strong>
            <span class="advisory-detail">{finding.detail}</span>
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<div class="top-bar">
  <div class="layout-card summary-cards">
    <SummaryCard label="Total Messages" value={data.aggregate.totalMessages.toLocaleString()} />
    <SummaryCard label="Delivered / not actioned" value="{passRate}%" />
    <SummaryCard label="Unique IPs" value={data.aggregate.uniqueIps} />
    <SummaryCard label="Reports" value={data.aggregate.reportCount} />
    <SummaryCard label="SPF Pass Rate" value="{data.aggregate.spfPassRate}%" />
    <SummaryCard label="DKIM Pass Rate" value="{data.aggregate.dkimPassRate}%" />
    <SummaryCard
      label="Spoofing Blocked"
      value={data.aggregate.spoofingAttempts.toLocaleString()}
      subtitle="failed SPF + DKIM, rejected/quarantined"
    />
  </div>

  <aside class="sidebar">
    <Calendar
      displayMonth={data.displayMonth}
      currentMonth={data.currentMonth}
      today={data.today}
      selectedDate={data.dateFilter}
      domain={data.domain}
    />
  </aside>
</div>

<div class="content">
  <div class="tabs">
    <details name="domain-tab" open>
      <summary>
        Source IPs
        <span class="tag mini tab-count">{data.aggregate.sourceIpBreakdown.length}</span>
      </summary>
      <section class="section">
        <h2>Source IP Analysis</h2>
        {#if formResult?.intent === "refresh-ips" && formResult.started}
          <div class="callout fill notice">
            Refreshing IP details for {data.domain}. This runs in the background.
          </div>
        {/if}
        <p class="scope-note">
          Aggregate reports show domain-level statistics only. The specific sender
          address, subject, and recipients are not included in this report type.
        </p>
        <p class="hint">
          “Refresh IP details” looks up the network operator and country for each source IP so this
          Source IP table can show who is really sending mail for the domain.
        </p>
        {#if data.aggregate.sourceIpBreakdown.length === 0}
          <p class="empty">No source IPs found{data.dateFilter ? " for this date" : ""}.</p>
        {:else}
          <div class="table">
            <table>
              <thead>
                <tr>
                  <th>Source IP</th>
                  <th>Origin</th>
                  <th>Verdict</th>
                  <th class="num">Messages</th>
                  <th class="num">SPF Pass</th>
                  <th class="num">SPF Fail</th>
                  <th class="num">DKIM Pass</th>
                  <th class="num">DKIM Fail</th>
                  <th>Dispositions</th>
                </tr>
              </thead>
              <tbody>
                {#each data.aggregate.sourceIpBreakdown as row}
                  {@const hasFailure = row.spfFail > 0 || row.dkimFail > 0}
                  {@const hasAction = row.dispositions.some((disposition) => disposition !== "none")}
                  <tr class:row-warn={hasFailure && !hasAction} class:row-fail={hasAction}>
                    <td class="ip">
                      {row.ip}
                      {#if row.headerFroms.length > 0}
                        <span class="header-from">From: {row.headerFroms.join(", ")}</span>
                      {/if}
                      {#if row.spfResults.length > 0 || row.dkimResults.length > 0}
                        <span class="auth-detail">
                          {#if row.spfResults.length > 0}spf={row.spfResults.join("/")}{/if}
                          {#if row.dkimResults.length > 0}dkim={row.dkimResults.join("/")}{/if}
                        </span>
                      {/if}
                      {#if row.policyReasons.length > 0}
                        <span class="policy-reason">{row.policyReasons.join("; ")}</span>
                      {/if}
                    </td>
                    <td class="origin">{ipOrigin(row)}</td>
                    <td>
                      <span class="tag verdict-{row.verdict}">{verdictLabel(row.verdict)}</span>
                    </td>
                    <td class="num">{row.count.toLocaleString()}</td>
                    <td class="num pass">{row.spfPass.toLocaleString()}</td>
                    <td class="num fail">{row.spfFail > 0 ? row.spfFail.toLocaleString() : "—"}</td>
                    <td class="num pass">{row.dkimPass.toLocaleString()}</td>
                    <td class="num fail">{row.dkimFail > 0 ? row.dkimFail.toLocaleString() : "—"}</td>
                    <td>
                      {#each row.dispositions as disposition}
                        <span class="tag disposition disposition-{disposition}">{disposition}</span>
                      {/each}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>
    </details>

    <details name="domain-tab">
      <summary>
        Authorized senders
        <span class="tag mini tab-count">{data.aggregate.senderAlignment.length}</span>
      </summary>
      <section class="section">
        <h2>Authorized Senders</h2>
        <p class="scope-note">
          Source IPs whose mail passed DMARC (SPF or DKIM aligned to your domain). These are
          your legitimate senders — if a sender you recognize is missing here, your SPF/DKIM DNS
          records may need updating.
        </p>
        {#if data.aggregate.senderAlignment.length === 0}
          <p class="empty">No aligned senders found{data.dateFilter ? " for this date" : ""}.</p>
        {:else}
          <div class="table">
            <table>
              <thead>
                <tr>
                  <th>Source IP</th>
                  <th>Origin</th>
                  <th class="num">Messages</th>
                  <th>SPF Aligned</th>
                  <th>DKIM Aligned</th>
                </tr>
              </thead>
              <tbody>
                {#each data.aggregate.senderAlignment as row}
                  <tr>
                    <td class="ip">{row.ip}</td>
                    <td class="origin">{ipOrigin(row)}</td>
                    <td class="num">{row.count.toLocaleString()}</td>
                    <td>
                      {#if row.spfAligned}
                        <span class="align align-yes" title="SPF aligned">✓ Aligned</span>
                      {:else}
                        <span class="align align-no" title="not SPF aligned">— </span>
                      {/if}
                    </td>
                    <td>
                      {#if row.dkimAligned}
                        <span class="align align-yes" title="DKIM aligned">✓ Aligned</span>
                      {:else}
                        <span class="align align-no" title="not DKIM aligned">— </span>
                      {/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>
    </details>

    <details name="domain-tab">
      <summary>
        Reports
        <span class="tag mini tab-count">{data.reports.length}{data.cursor ? "+" : ""}</span>
      </summary>
      <section class="section">
        <h2>
          Reports
          {#if data.dateFilter}
            <span class="date-filter-label">
              — {formatDate(Date.parse(`${data.dateFilter}T00:00:00Z`) / 1000)}
              <a href="/domains/{data.domain}" class="clear-filter">Clear filter</a>
            </span>
          {/if}
        </h2>

        {#if data.reports.length === 0}
          <p class="empty">No reports found{data.dateFilter ? " for this date" : " for this domain"}.</p>
        {:else}
          <div class="table">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Organization</th>
                  <th class="num">Messages</th>
                  <th class="num">Pass</th>
                  <th class="num">Fail</th>
                  <th class="num">Delivered</th>
                  <th>Policy</th>
                </tr>
              </thead>
              <tbody>
                {#each data.reports as report}
                  {@const rate = report.totalMessages > 0 ? Math.round((report.totalPass / report.totalMessages) * 100) : 0}
                  <tr>
                    <td class="date">
                      <a href={reportHref(report)}>
                        {formatDate(report.dateRangeBegin)}
                      </a>
                    </td>
                    <td>{report.orgName}</td>
                    <td class="num">{report.totalMessages.toLocaleString()}</td>
                    <td class="num">{report.totalPass.toLocaleString()}</td>
                    <td class="num">{report.totalFail.toLocaleString()}</td>
                    <td class="num rate">{rate}%</td>
                    <td><code>{report.policy}</code></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>

          {#if data.cursor}
            <p class="load-more">
              <a href="?cursor={data.cursor}" class="button ghost">Load more &rarr;</a>
            </p>
          {/if}
        {/if}
      </section>
    </details>
  </div>
</div>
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

  .domain-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--vs-s);
    margin-bottom: var(--vs-m);
  }

  .breadcrumbs > ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .domain-header-main {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }

  .actions-trigger {
    font-size: 1.35rem;
    line-height: 1;
  }

  /* Gap: graffiti dropdown items are single-line links/buttons; our refresh
     actions stack a label, an inline explanation and a run status, so the
     item is a column. Everything else (surface, hover, dimmed aria-disabled)
     is graffiti .dropdown-menu. */
  .action-item {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    white-space: normal;
    align-items: flex-start;
    text-align: start;
  }

  .action-label {
    font-weight: var(--fw-medium);
    color: var(--fg);
  }

  .action-inline {
    font-size: 0.8rem;
    color: var(--fg-5);
  }

  .confirm-dialog {
    max-inline-size: 34rem;
  }

  .confirm-dialog h2 {
    margin: 0 0 0.5rem;
  }

  .confirm-description {
    margin: 0 0 var(--vs-base);
    color: var(--fg-7);
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--vs-s);
  }

  .confirm-actions form {
    display: inline;
  }

  .error {
    color: var(--error);
    margin: 0 0 1rem;
  }

  .notice {
    margin: 0 0 1rem;
    font-size: 0.9rem;
  }

  .setup-health {
    margin-bottom: var(--vs-l);
  }

  .setup-head {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: var(--vs-s);
    min-height: 2rem;
  }

  .setup-head h2 {
    margin: 0;
  }

  .dns-summary {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.75rem;
    font-size: 0.85rem;
    color: var(--fg-7);
    min-height: 1.75rem;
  }

  .dns-check-inline {
    font-size: 0.8rem;
    padding-block: 0.15rem;
  }

  .dns-metric code {
    font-size: 0.8rem;
  }

  .dns-note,
  .dns-checked {
    color: var(--fg-5);
  }

  .advisory-ok {
    color: var(--success);
    font-size: 0.9rem;
    margin: 0;
  }

  .advisory-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .advisory-row {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    font-size: 0.85rem;
  }

  .advisory-chip {
    --tag-color: var(--fg-5);
    text-transform: uppercase;
    font-size: 0.65rem;
    letter-spacing: 0.03em;
    flex-shrink: 0;
    min-inline-size: 4.75rem;
    justify-content: center;
    text-align: center;
    margin-block-start: 0.05rem;
  }

  /* Severity hue only — the chip pill itself is graffiti .tag. */
  .severity-ok .advisory-chip {
    --tag-color: var(--success);
  }

  .severity-info .advisory-chip {
    --tag-color: var(--gray, var(--fg-5));
  }

  .severity-warning .advisory-chip {
    --tag-color: var(--warning);
  }

  .severity-critical .advisory-chip {
    --tag-color: var(--error);
  }

  .advisory-text {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }

  .advisory-detail {
    color: var(--fg-7);
    max-width: 80ch;
  }

  .hint {
    margin: -0.25rem 0 0.75rem;
    font-size: 0.85rem;
    color: var(--fg-5);
    max-width: 60ch;
  }

  .domain-actions {
    --anchor: --domain-actions;
  }

  .tabs {
    --tab-count: 3;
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

  .summary-cards {
    --min-card-width: 9rem;
    --gap: var(--vs-s);
    flex: 1;
    min-width: 0;
    align-content: start;
  }

  .top-bar {
    display: flex;
    gap: var(--vs-m);
    align-items: flex-start;
    margin-bottom: var(--vs-l);
  }

  .sidebar {
    flex-shrink: 0;
  }

  .content {
    width: 100%;
  }

  .section {
    margin-bottom: var(--vs-l);
  }

  /* Count badge inside the graffiti tab <summary>: a compact neutral tag.
     .tabs styles the underline track; we only tune the little counter. */
  .tab-count {
    --tag-color: var(--fg-5);
    font-size: 0.7rem;
    padding: 0.02rem 0.4rem;
    margin-inline-start: 0.4rem;
  }

  :global(.tabs > details[open]) .tab-count {
    --tag-color: var(--primary);
  }

  .empty {
    color: var(--fg-7);
    font-size: 0.9rem;
  }

  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .rate {
    color: var(--fg-7);
  }

  .ip {
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
    font-size: 0.85rem;
  }

  .header-from,
  .auth-detail,
  .policy-reason {
    display: block;
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
    font-size: 0.7rem;
    color: var(--fg-5);
    margin-top: 0.15rem;
  }

  .auth-detail {
    display: flex;
    gap: var(--pad-s);
  }

  .origin {
    font-size: 0.8rem;
    color: var(--fg-7);
  }

  .scope-note {
    font-size: 0.8rem;
    color: var(--fg-7);
    margin: -0.25rem 0 0.75rem;
    max-width: 60ch;
  }

  /* Verdict/disposition badges are graffiti .tag; we only choose the hue. */
  .verdict-legitimate {
    --tag-color: var(--success);
  }

  .verdict-forwarded {
    --tag-color: var(--gray, var(--fg-5));
  }

  .verdict-suspicious {
    --tag-color: var(--warning);
  }

  .verdict-spoofing {
    --tag-color: var(--error);
  }

  .pass {
    color: var(--success);
  }

  .fail {
    color: var(--error);
  }

  /* Alignment indicator for the Authorized Senders table. */
  .align {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 0.8rem;
    font-weight: var(--fw-medium);
  }

  .align-yes {
    color: var(--success);
  }

  .align-no {
    color: var(--fg-4);
  }

  /* Gap: full-row tint for flagged rows — graffiti has no row-status utility. */
  .row-warn td {
    background: color-mix(in oklab, var(--warning) 16%, var(--bg));
  }

  .row-fail td {
    background: color-mix(in oklab, var(--error) 12%, var(--bg));
  }

  .disposition {
    --tag-color: var(--gray, var(--fg-5));
    margin-right: 0.25rem;
  }

  .disposition-quarantine {
    --tag-color: var(--warning);
  }

  .disposition-reject {
    --tag-color: var(--error);
  }

  .date {
    white-space: nowrap;
  }

  .date-filter-label {
    font-size: 0.875rem;
    font-weight: 400;
    color: var(--fg-7);
  }

  .clear-filter {
    font-size: 0.8rem;
    margin-left: 0.5rem;
  }

  .load-more {
    margin-top: 1rem;
    font-size: 0.875rem;
  }

  @media (max-width: 900px) {
    .top-bar {
      flex-direction: column;
    }

    .summary-cards {
      width: 100%;
    }

    .sidebar {
      align-self: center;
    }
  }
</style>
