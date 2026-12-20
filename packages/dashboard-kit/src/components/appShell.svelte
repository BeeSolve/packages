<script lang="ts">
  import { page } from "$app/state";
  import type { Snippet } from "svelte";

  import "../graffiti.ts";
  import ThemeSwitcher from "./themeSwitcher.svelte";
  import VersionFooter from "./versionFooter.svelte";

  interface NavLink {
    readonly href: string;
    readonly label: string;
    readonly adminOnly?: boolean;
  }

  let {
    brand,
    links,
    user,
    header,
    children,
  }: {
    brand: string;
    links: ReadonlyArray<NavLink>;
    user: { readonly type: "admin" | "user" } | null;
    header?: Snippet;
    children: Snippet;
  } = $props();

  function sectionOf(href: string): string {
    const [, first = ""] = href.split("/");
    return first;
  }

  function isActive(href: string, pathname: string): boolean {
    if (href === "/") return pathname === "/";
    return sectionOf(pathname) === sectionOf(href);
  }

  const visibleLinks = $derived(links.filter((link) => !link.adminOnly || user?.type === "admin"));
</script>

<div class="app">
  <header class="app-header">
    <nav class="nav">
      <a href="/" class="nav-brand">{brand}</a>
      <div class="nav-links">
        {#if user != null}
          {#each visibleLinks as link (link.href)}
            <a
              href={link.href}
              class={["nav-link", isActive(link.href, page.url.pathname) && "active"]}
              aria-current={isActive(link.href, page.url.pathname) ? "page" : undefined}
            >
              {link.label}
            </a>
          {/each}
        {/if}
      </div>
      <div class="nav-actions">
        {@render header?.()}
        <ThemeSwitcher />
        {#if user != null}
          <form method="POST" action="/auth/signOut" class="nav-sign-out">
            <input type="hidden" name="redirectTo" value="/sign-in" />
            <button type="submit" class="button minimal">Sign out</button>
          </form>
        {/if}
      </div>
    </nav>
  </header>

  <main class="app-main">
    {@render children()}
  </main>

  <VersionFooter />
</div>

<style>
  :global(form > button[type="submit"]) {
    margin-block-start: var(--vs-base);
  }

  :global(code) {
    font-size: 0.8rem;
    padding: 0.1rem 0.4rem;
    background: var(--fg-05);
    border-radius: var(--br-s);
  }

  :global(.error) {
    color: var(--error);
    background: color-mix(in oklab, var(--error) 12%, var(--bg));
    padding: var(--pad-s) var(--pad-m);
    border-radius: var(--br-m);
    font-size: 0.875rem;
  }

  :global(a:visited:where(:not(.button))) {
    color: var(--primary);
  }

  .app {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  .app-header {
    border-bottom: var(--border-1);
    padding: 0 var(--pad-m);
  }

  .nav {
    display: flex;
    align-items: center;
    gap: var(--vs-l);
    height: 3.5rem;
    max-width: 72rem;
    margin: 0 auto;
    width: 100%;
  }

  .nav-brand {
    font-weight: var(--fw-bold);
    font-size: 1rem;
    color: var(--fg);
    text-decoration: none;
  }

  .nav-brand:hover {
    text-decoration: none;
  }

  .nav-links {
    display: flex;
    gap: var(--vs-xs, 0.25rem);
  }

  .nav-link {
    font-size: 0.875rem;
    color: var(--fg-7);
    text-decoration: none;
    padding: var(--vs-xs, 0.3rem) var(--pad-s);
    border-radius: var(--br-m);
    transition:
      background var(--d-base, 0.15s) ease,
      color var(--d-base, 0.15s) ease;
  }

  .nav-link:hover {
    color: var(--fg);
    text-decoration: none;
    background: var(--fg-05);
  }

  .nav-link.active,
  .nav-link.active:visited {
    color: var(--white);
    font-weight: var(--fw-medium);
    background: var(--primary);
  }

  .nav-link.active:hover {
    color: var(--white);
    background: var(--primary-opaque-6);
  }

  .nav-actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: var(--vs-base);
  }

  .nav-sign-out {
    display: flex;
    align-items: center;
  }

  .nav-sign-out button[type="submit"] {
    margin-block-start: 0;
  }

  .app-main {
    flex: 1;
    max-width: 72rem;
    margin: 0 auto;
    padding: var(--vs-l) var(--pad-m);
    width: 100%;
    min-width: 0;
  }

  @media (max-width: 40rem) {
    .nav {
      height: auto;
      flex-wrap: wrap;
      gap: var(--vs-s) var(--vs-base);
      padding-block: var(--vs-s);
    }

    .nav-brand {
      flex: 1 1 auto;
    }

    .nav-links {
      order: 3;
      flex-basis: 100%;
      gap: var(--vs-base);
    }

    .nav-actions {
      margin-left: 0;
    }
  }
</style>
