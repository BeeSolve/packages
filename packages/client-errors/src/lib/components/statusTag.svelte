<script lang="ts">
  import { type ErrorStatus, statusLabels } from "#lib/errorGroups.ts";

  let { status, regressed = false }: { status: ErrorStatus; regressed?: boolean } = $props();

  const colors: Record<ErrorStatus, string> = {
    new: "var(--error)",
    inProgress: "var(--warning)",
    resolved: "var(--success)",
    ignored: "var(--fg-5)",
  };
</script>

<span class="tag" style="--tag-color: {colors[status]}">{statusLabels[status]}</span>
{#if regressed}
  <span class="tag" style="--tag-color: var(--warning)">Regressed</span>
{/if}
