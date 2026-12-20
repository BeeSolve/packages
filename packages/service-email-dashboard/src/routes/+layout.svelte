<script lang="ts">
  import AppShell from "@beesolve/dashboard-kit/components/appShell.svelte";

  let { data, children } = $props();

  const links = [
    { href: "/", label: "Overview" },
    { href: "/messages", label: "Messages" },
    { href: "/recipients", label: "Recipients" },
    { href: "/users", label: "Users", adminOnly: true },
  ];
</script>

<AppShell brand="Email Dashboard" {links} user={data.user}>
  {@render children()}
</AppShell>
