<script lang="ts">
  import "@drop-in/graffiti";

  let { children } = $props();
</script>

<main class="readable stack">
  {@render children()}
</main>
