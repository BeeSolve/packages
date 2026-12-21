import { describe, expect, it } from "bun:test";

import * as v from "valibot";
import type { UserConfig } from "vite";

import { dashboardViteConfig } from "../src/vite.ts";

describe("dashboardViteConfig", () => {
  const config = dashboardViteConfig({ adapterOut: "dist/build", appVersion: "1.2.3" });

  it("defines the app version", () => {
    expect(config.define).toEqual({ __APP_VERSION__: '"1.2.3"' });
  });

  it("pins the lightningcss targets so light-dark() survives", () => {
    expect(config.css?.lightningcss?.targets).toEqual({
      chrome: 123 << 16,
      edge: 123 << 16,
      firefox: 120 << 16,
      safari: (17 << 16) | (5 << 8),
    });
    expect(config.build?.cssTarget).toEqual(["chrome123", "edge123", "firefox120", "safari17.5"]);
  });

  it("externalizes lambda-fetch-api for SSR", () => {
    expect(config.ssr?.external).toEqual(["@beesolve/lambda-fetch-api"]);
    expect(config.ssr?.noExternal).toContain("@drop-in/graffiti");
  });

  it("accepts extra CSP sources per directive", () => {
    expect(() =>
      dashboardViteConfig({
        adapterOut: "dist/build",
        appVersion: "1.2.3",
        csp: { "img-src": ["blob:"], "frame-src": ["self"] },
      }),
    ).not.toThrow();
  });

  it("rejects unsafe-inline in CSP sources", () => {
    expect(() =>
      dashboardViteConfig({
        adapterOut: "dist/build",
        appVersion: "1.2.3",
        csp: { "style-src": ["unsafe-inline"] },
      }),
    ).toThrow();
  });

  it("rejects a wildcard CSP source", () => {
    expect(() =>
      dashboardViteConfig({
        adapterOut: "dist/build",
        appVersion: "1.2.3",
        csp: { "img-src": ["*"] },
      }),
    ).toThrow();
  });
});

describe("dashboardViteConfig CSP", () => {
  it("restricts the directives strictCsp leaves open to self", async () => {
    const directives = await kitCspDirectives(
      dashboardViteConfig({ adapterOut: "dist/build", appVersion: "1" }),
    );
    expect(directives).toMatchObject({
      "script-src": ["self"],
      "style-src": ["self"],
      "frame-ancestors": ["self"],
      "frame-src": ["self"],
      "media-src": ["self"],
      "worker-src": ["self"],
      "manifest-src": ["self"],
    });
  });

  it("adds extra sources to the defaults", async () => {
    const directives = await kitCspDirectives(
      dashboardViteConfig({
        adapterOut: "dist/build",
        appVersion: "1",
        csp: { "img-src": ["blob:"], "frame-src": ["https://example.com"] },
      }),
    );
    expect(directives["img-src"]).toEqual(["self", "data:", "blob:"]);
    expect(directives["frame-src"]).toEqual(["self", "https://example.com"]);
  });

  it("keeps a source passed twice once", async () => {
    const directives = await kitCspDirectives(
      dashboardViteConfig({
        adapterOut: "dist/build",
        appVersion: "1",
        csp: { "frame-src": ["self"] },
      }),
    );
    expect(directives["frame-src"]).toEqual(["self"]);
  });
});

const kitOptionsSchema = v.object({
  name: v.literal("vite-plugin-sveltekit-setup"),
  api: v.object({
    options: v.object({
      csp: v.object({ directives: v.record(v.string(), v.unknown()) }),
    }),
  }),
});

async function kitCspDirectives(config: UserConfig): Promise<Record<string, unknown>> {
  const plugins = (await Promise.all((config.plugins ?? []).map(async (plugin) => plugin))).flat(3);
  const setup = plugins.find((plugin) => v.is(kitOptionsSchema, plugin));
  return v.parse(kitOptionsSchema, setup).api.options.csp.directives;
}
