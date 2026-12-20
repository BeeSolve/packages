<script lang="ts">
  import AppShell from "@beesolve/dashboard-kit/components/appShell.svelte";

  let { data, children } = $props();

  const links = [
    { href: "/", label: "Overview" },
    { href: "/breakdowns/status", label: "Breakdowns" },
    { href: "/urls", label: "URLs" },
    { href: "/watch", label: "Watchlist" },
    { href: "/settings", label: "Settings", adminOnly: true },
  ];
</script>

<AppShell brand="Analytics Dashboard" {links} user={data.user}>
  {@render children()}
</AppShell>

<style>
  /* Shared control-panel styling used by the analytics pages (Overview,
     Breakdowns, Watchlist). A labeled row of chip groups + the period picker,
     so granularity, traffic tier and period read as three distinct choices
     rather than one undifferentiated wall of buttons. */
  :global(.controls-panel) {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--vs-l) var(--vs-xl, 2rem);
    padding: var(--pad-l);
    border: var(--border-1);
    border-radius: var(--br-m);
    background: var(--fg-05);
    margin-block-end: var(--vs-l);
  }

  :global(.control-field) {
    display: flex;
    flex-direction: column;
    gap: var(--vs-s);
  }

  /* The period picker always sits on its own row so the controls panel keeps a
     consistent two-row shape regardless of grain (the hour grain adds an extra
     select that would otherwise wrap the picker only sometimes). */
  :global(.control-field.period-field) {
    flex-basis: 100%;
  }

  :global(.control-label) {
    display: inline-flex;
    align-items: center;
    gap: 0.4em;
    font-size: 0.72rem;
    font-weight: var(--fw-semibold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--fg-5);
  }

  :global(.info-dot) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1rem;
    height: 1rem;
    border-radius: 50%;
    border: 1px solid var(--fg-3);
    color: var(--fg-5);
    font-size: 0.6rem;
    font-weight: var(--fw-bold);
    text-transform: none;
  }

  :global(.chip-group) {
    gap: var(--vs-s);
    flex-wrap: wrap;
  }

  :global(.chip.selected),
  :global(.chip.selected:visited),
  :global(.chip[aria-pressed="true"]) {
    color: var(--white);
  }

  /* Chips rendered as links (dimension nav) should read as chips, not links —
     drop the global anchor underline and link color on the unselected state. */
  :global(a.chip),
  :global(a.chip:visited),
  :global(a.chip:hover) {
    text-decoration: none;
    color: var(--fg);
  }

  :global(a.chip.selected),
  :global(a.chip.selected:visited) {
    color: var(--white);
  }

  :global(.page-head) {
    justify-content: space-between;
    align-items: center;
    gap: var(--vs-base);
    margin-block-end: var(--vs-l);
  }

  :global(.page-head h1) {
    margin: 0;
    font-size: 1.5rem;
  }
</style>
