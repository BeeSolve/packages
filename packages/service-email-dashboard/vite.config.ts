import { sveltekit } from "@sveltejs/kit/vite";
import adapter from "kit-on-lambda";
import { defineConfig } from "vite";

import packageJson from "./package.json" with { type: "json" };

// Vite 8 uses lightningcss as its default CSS transformer. Without an explicit
// target, lightningcss lowers modern CSS — including `light-dark()`, which
// graffiti relies on for theming — into a `prefers-color-scheme` media-query
// polyfill (`--lightningcss-light`/`--lightningcss-dark`). That polyfill only
// tracks the OS preference and ignores the `color-scheme` property, so the
// runtime theme toggle (which flips `color-scheme` on <html>) has no effect in
// the built app even though it works in `vite dev` where the transform is not
// applied. Pin the CSS target to browsers with native `light-dark()` support
// (Baseline mid-2024) so lightningcss leaves it intact.
// lightningcss version encoding: (major << 16) | (minor << 8) | patch.
const cssTargets = {
  chrome: 123 << 16,
  edge: 123 << 16,
  firefox: 120 << 16,
  safari: (17 << 16) | (5 << 8),
};

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  plugins: [
    sveltekit({
      adapter: adapter({ out: "dist/build" }),
      // Use absolute asset paths (/_app/...) instead of relative (./_app/...).
      // kit-on-lambda serves routes dynamically, so relative paths resolve
      // against the current route depth (e.g. /domains/_app/...) and 404,
      // stripping styling on nested routes.
      paths: { relative: false },
      csp: {
        mode: "auto",
        directives: {
          "default-src": ["self"],
          "script-src": ["self"],
          "style-src": ["self", "unsafe-inline"],
          "style-src-attr": ["unsafe-inline"],
          "img-src": ["self", "data:", "https:"],
          "font-src": ["self"],
          "connect-src": ["self"],
          "object-src": ["none"],
          "base-uri": ["self"],
          "form-action": ["self"],
          "frame-ancestors": ["none"],
        },
      },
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
    // SvelteKit's SSR build defaults `cssTarget` to a Node target ("node18.13"),
    // which lightningcss reads as an ancient browser set and uses to lower
    // `light-dark()` into the prefers-color-scheme polyfill — regardless of
    // `css.lightningcss.targets`. Pin a modern browser cssTarget so the two
    // agree and `light-dark()` survives.
    cssTarget: ["chrome123", "edge123", "firefox120", "safari17.5"],
  },
  ssr: {
    external: ["@beesolve/lambda-fetch-api"],
  },
});
