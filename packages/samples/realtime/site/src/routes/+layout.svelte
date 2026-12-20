<script lang="ts">
  import "@beesolve/dashboard-kit/graffiti";

  let { children } = $props();
</script>

<main class="readable stack">
  {@render children()}
</main>
