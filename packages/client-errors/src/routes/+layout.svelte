<script lang="ts">
  import AppShell from "@beesolve/dashboard-kit/components/appShell.svelte";

  let { data, children } = $props();

  const links = [
    { href: "/", label: "Errors" },
    { href: "/users", label: "Users", adminOnly: true },
  ];
</script>

<AppShell brand="Client Errors" {links} user={data.user}>
  {@render children()}
</AppShell>
