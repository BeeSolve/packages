<script lang="ts">
  import AppShell from "@beesolve/dashboard-kit/components/appShell.svelte";

  let { data, children } = $props();

  const links = [
    { href: "/", label: "Domains" },
    { href: "/stats", label: "Stats", adminOnly: true },
    { href: "/users", label: "Users", adminOnly: true },
  ];
</script>

<AppShell brand="DMARC Dashboard" {links} user={data.user}>
  {@render children()}
</AppShell>
