import { describe, expect, it } from "bun:test";

import { isCookielessNavigation, sessionRecoveryResponse } from "../src/sessionRecovery.ts";

function navigation(headers: Record<string, string>, method = "GET"): Request {
  return new Request("https://example.com/app", {
    method,
    headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", ...headers },
  });
}

describe("isCookielessNavigation", () => {
  it("is true for a document navigation without a site context", () => {
    expect(isCookielessNavigation(navigation({ "sec-fetch-site": "none" }))).toBe(true);
  });

  it("is true for a cross-site document navigation", () => {
    expect(isCookielessNavigation(navigation({ "sec-fetch-site": "cross-site" }))).toBe(true);
  });

  it("is false once the navigation starts from the same origin", () => {
    expect(isCookielessNavigation(navigation({ "sec-fetch-site": "same-origin" }))).toBe(false);
  });

  it("is false when the browser sends no fetch metadata", () => {
    expect(isCookielessNavigation(new Request("https://example.com/app"))).toBe(false);
  });

  it("is false for fetch requests", () => {
    const request = navigation({ "sec-fetch-site": "none", "sec-fetch-mode": "cors" });

    expect(isCookielessNavigation(request)).toBe(false);
  });

  it("is false for non-GET requests", () => {
    expect(isCookielessNavigation(navigation({ "sec-fetch-site": "none" }, "POST"))).toBe(false);
  });
});

describe("sessionRecoveryResponse", () => {
  it("refreshes to the same URL and is never cached", async () => {
    const response = sessionRecoveryResponse();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toContain('http-equiv="refresh" content="0"');
  });
});
