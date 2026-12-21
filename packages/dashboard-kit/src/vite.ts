import { sveltekit } from "@sveltejs/kit/vite";
import adapter from "kit-on-lambda";
import { strictCsp } from "kit-on-lambda/csp";
import type { UserConfig } from "vite";
import { defineConfig } from "vite";

export interface DashboardViteConfigProps {
  /** Output directory of the kit-on-lambda adapter, e.g. `dist/build`. */
  readonly adapterOut: string;
  /** Exposed to the app as `__APP_VERSION__`. */
  readonly appVersion: string;
  /**
   * Extra sources merged into the strict CSP per directive, e.g.
   * `{ "img-src": ["blob:"], "frame-src": ["self"] }`. `unsafe-*` sources and `*` throw.
   */
  readonly csp?: NonNullable<Parameters<typeof strictCsp>[0]>["sources"];
}

/**
 * Vite config shared by the dashboards.
 */
export function dashboardViteConfig(props: DashboardViteConfigProps): UserConfig {
  return defineConfig({
    define: {
      __APP_VERSION__: JSON.stringify(props.appVersion),
    },
    plugins: [
      sveltekit({
        adapter: adapter({ out: props.adapterOut }),
        // kit-on-lambda serves routes dynamically, so relative asset paths resolve against the
        // current route depth (e.g. /domains/_app/...) and 404, stripping styling on nested routes.
        paths: { relative: false },
        csp: dashboardCsp(props.csp),
        experimental: { remoteFunctions: true },
        compilerOptions: { experimental: { async: true } },
      }),
    ],
    css: {
      transformer: "lightningcss",
      lightningcss: {
        targets: cssTargets,
      },
    },
    build: {
      cssMinify: "lightningcss",
      // SvelteKit's SSR build defaults `cssTarget` to a Node target ("node18.13"), which
      // lightningcss reads as an ancient browser set and uses to lower `light-dark()` into the
      // prefers-color-scheme polyfill, regardless of `css.lightningcss.targets`. Pin a modern
      // browser cssTarget so the two agree and `light-dark()` survives.
      cssTarget: ["chrome123", "edge123", "firefox120", "safari17.5"],
    },
    ssr: {
      external: ["@beesolve/lambda-fetch-api"],
      noExternal: ["@drop-in/graffiti"],
    },
  });
}

// Vite 8 uses lightningcss as its default CSS transformer. Without an explicit target it lowers
// modern CSS, including `light-dark()` which graffiti relies on for theming, into a
// `prefers-color-scheme` media-query polyfill. That polyfill only tracks the OS preference and
// ignores `color-scheme`, so the runtime theme toggle has no effect in the built app even though
// it works in `vite dev`. Pin the target to browsers with native `light-dark()` support
// (Baseline mid-2024). lightningcss version encoding: (major << 16) | (minor << 8) | patch.
const cssTargets = {
  chrome: 123 << 16,
  edge: 123 << 16,
  firefox: 120 << 16,
  safari: (17 << 16) | (5 << 8),
};

// `strictCsp` sets no `default-src`, so these fetch directives would otherwise be unrestricted.
function dashboardCsp(
  sources: DashboardViteConfigProps["csp"] = {},
): ReturnType<typeof strictCsp>["csp"] {
  return strictCsp({
    sources: {
      ...sources,
      "frame-src": ["self", ...(sources["frame-src"] ?? [])],
      "media-src": ["self", ...(sources["media-src"] ?? [])],
      "worker-src": ["self", ...(sources["worker-src"] ?? [])],
      "manifest-src": ["self", ...(sources["manifest-src"] ?? [])],
    },
  }).csp;
}
