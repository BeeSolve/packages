import { describe, expect, it } from "bun:test";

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
