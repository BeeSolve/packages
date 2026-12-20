<script lang="ts">
  import { type ErrorStatus, statusLabels } from "#lib/errorGroups.ts";

  let { status, regressed = false }: { status: ErrorStatus; regressed?: boolean } = $props();
</script>

<span class="tag status-{status}">{statusLabels[status]}</span>
{#if regressed}
  <span class="tag status-regressed">Regressed</span>
{/if}

<style>
  .tag.status-new {
    --tag-color: var(--error);
  }

  .tag.status-inProgress,
  .tag.status-regressed {
    --tag-color: var(--warning);
  }

  .tag.status-resolved {
    --tag-color: var(--success);
  }

  .tag.status-ignored {
    --tag-color: var(--fg-5);
  }
</style>
