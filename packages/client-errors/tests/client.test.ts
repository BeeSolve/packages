import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import * as v from "valibot";

import type * as ClientModule from "../src/client.ts";
import type { ReportClientErrorsProps } from "../src/client.ts";
import { clientErrorLimits, clientErrorSources, reportBodySchema } from "../src/model.ts";

type Listener = (event: unknown) => void;

interface Call {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

interface Harness {
  calls: Array<Call>;
  listeners: Record<string, Array<Listener>>;
  client: typeof ClientModule;
  fetchBehavior: { mode: "ok" | "reject" | "throw" };
}

const globalKeys = ["window", "location", "navigator", "fetch"] as const;
const originals = Object.fromEntries(
  globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
let counter = 0;
let harness: Harness;

beforeEach(async () => {
  const calls: Array<Call> = [];
  const listeners: Record<string, Array<Listener>> = {};
  const fetchBehavior: Harness["fetchBehavior"] = { mode: "ok" };

  Object.assign(globalThis, {
    window: {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener: (type: string, listener: Listener) => {
        (listeners[type] ??= []).push(listener);
      },
      removeEventListener: (type: string, listener: Listener) => {
        listeners[type] = (listeners[type] ?? []).filter((item) => item !== listener);
      },
    },
    location: { href: "https://app.example.com/page?x=1" },
    navigator: { language: "cs-CZ" },
    fetch: (url: string, init: RequestInit) => {
      if (fetchBehavior.mode === "throw") throw new Error("sync failure");
      calls.push({ url, init, body: JSON.parse(typeof init.body === "string" ? init.body : "{}") });
      return fetchBehavior.mode === "reject"
        ? Promise.reject(new Error("network"))
        : Promise.resolve(new Response(null, { status: 204 }));
    },
  });

  counter += 1;
  const client = await import(`../src/client.ts?fresh=${counter}`);
  harness = { calls, listeners, client, fetchBehavior };
});

afterEach(() => {
  for (const key of globalKeys) {
    const original = originals[key];
    if (original == null) Reflect.deleteProperty(globalThis, key);
    else Object.defineProperty(globalThis, key, original);
  }
});

function register(props?: ReportClientErrorsProps): () => void {
  return harness.client.reportClientErrors(props);
}

function emit(type: string, event: unknown): void {
  for (const listener of harness.listeners[type] ?? []) listener(event);
}

function lengthOf(value: unknown): number {
  return typeof value === "string" ? value.length : -1;
}

function fail(message: string): Error {
  const error = new Error(message);
  error.stack = `Error: ${message}\n    at somewhere (app.js:1:1)`;
  return error;
}

describe("reportClientErrors", () => {
  it("posts a same-origin keepalive JSON request", () => {
    register({ release: "abc123" });
    emit("error", { error: fail("boom"), message: "boom" });

    expect(harness.calls).toHaveLength(1);
    const [call] = harness.calls;
    expect(call?.url).toBe("/report-error");
    expect(call?.init.method).toBe("POST");
    expect(call?.init.credentials).toBe("same-origin");
    expect(call?.init.keepalive).toBe(true);
    expect(call?.init.headers).toEqual({ "content-type": "application/json" });
    expect(call?.body).toMatchObject({
      source: "window",
      message: "Error: boom",
      url: "https://app.example.com/page?x=1",
      release: "abc123",
      viewport: "1280x720",
      language: "cs-CZ",
    });
  });

  it("uses a custom endpoint", () => {
    register({ endpoint: "https://api.example.com/errors" });
    emit("error", { error: fail("boom") });

    expect(harness.calls[0]?.url).toBe("https://api.example.com/errors");
  });

  it("produces bodies accepted by reportBodySchema for every source", () => {
    register();
    emit("error", { error: fail("one") });
    emit("unhandledrejection", { reason: "two" });
    harness.client.reportError(fail("three"));

    expect(harness.calls.map((call) => call.body.source)).toEqual([
      "window",
      "unhandledrejection",
      "manual",
    ]);
    for (const call of harness.calls) {
      expect(() => v.parse(reportBodySchema, call.body)).not.toThrow();
      expect(clientErrorSources.map(String)).toContain(String(call.body.source));
    }
  });

  it("stops at maxReportsPerPage", () => {
    register({ maxReportsPerPage: 2 });
    for (let index = 0; index < 5; index += 1) emit("error", { error: fail(`e${index}`) });

    expect(harness.calls).toHaveLength(2);
  });

  it("defaults to 10 reports per page", () => {
    register();
    for (let index = 0; index < 15; index += 1) emit("error", { error: fail(`e${index}`) });

    expect(harness.calls).toHaveLength(10);
  });

  it("dedupes identical message and stack", () => {
    register();
    emit("error", { error: fail("same") });
    emit("error", { error: fail("same") });
    harness.client.reportError(fail("same"));
    emit("error", { error: fail("other") });

    expect(harness.calls).toHaveLength(2);
  });

  it("drops errors rejected by filter", () => {
    register({ filter: (error) => !(error instanceof Error && error.message === "noise") });
    emit("error", { error: fail("noise") });
    emit("error", { error: fail("real") });

    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0]?.body.message).toBe("Error: real");
  });

  it("does not let a throwing filter surface", () => {
    register({
      filter: () => {
        throw new Error("filter failed");
      },
    });

    expect(() => emit("error", { error: fail("boom") })).not.toThrow();
    expect(harness.calls).toHaveLength(0);
  });

  it("truncates every field to the limits and stays schema-valid", () => {
    Object.assign(globalThis, {
      location: { href: `https://app.example.com/${"u".repeat(2000)}` },
      navigator: { language: "l".repeat(200) },
    });
    Object.assign(window, { innerWidth: "w".repeat(40), innerHeight: 1 });
    register({ release: "r".repeat(500) });
    const error = new Error("m".repeat(5000));
    error.stack = "s".repeat(9000);
    emit("error", { error });

    const body = harness.calls[0]?.body ?? {};
    expect(lengthOf(body.message)).toBe(clientErrorLimits.message);
    expect(lengthOf(body.stack)).toBe(clientErrorLimits.stack);
    expect(lengthOf(body.url)).toBe(clientErrorLimits.url);
    expect(lengthOf(body.release)).toBe(clientErrorLimits.release);
    expect(lengthOf(body.viewport)).toBe(clientErrorLimits.viewport);
    expect(lengthOf(body.language)).toBe(clientErrorLimits.language);
    expect(() => v.parse(reportBodySchema, body)).not.toThrow();
  });

  it("swallows fetch rejection and synchronous throw", async () => {
    register();
    harness.fetchBehavior.mode = "reject";
    expect(() => emit("error", { error: fail("a") })).not.toThrow();
    harness.fetchBehavior.mode = "throw";
    expect(() => emit("error", { error: fail("b") })).not.toThrow();
    await Promise.resolve();
  });

  it("adds one listener per event for two registrations", () => {
    const first = register();
    const second = register();

    expect(second).toBe(first);
    expect(harness.listeners.error).toHaveLength(1);
    expect(harness.listeners.unhandledrejection).toHaveLength(1);
    emit("error", { error: fail("boom") });
    expect(harness.calls).toHaveLength(1);
  });

  it("stops reporting after unregister, including manual reports", () => {
    const stop = register();
    stop();

    expect(harness.listeners.error).toHaveLength(0);
    expect(harness.listeners.unhandledrejection).toHaveLength(0);
    harness.client.reportError(fail("late"));
    expect(harness.calls).toHaveLength(0);
  });

  it("ignores cross-origin Script error. without a stack", () => {
    register();
    emit("error", { error: null, message: "Script error." });

    expect(harness.calls).toHaveLength(0);
  });

  it("reports an error event that has only a message", () => {
    register();
    emit("error", { error: null, message: "ResizeObserver loop" });

    expect(harness.calls[0]?.body).toMatchObject({ message: "ResizeObserver loop" });
  });

  it("describes non-Error values", () => {
    register();
    emit("unhandledrejection", { reason: { status: 502, body: { message: "bad gateway" } } });
    emit("unhandledrejection", { reason: { a: 1 } });
    emit("unhandledrejection", { reason: undefined });

    expect(harness.calls.map((call) => call.body.message)).toEqual([
      "HttpError 502: bad gateway",
      '{"a":1}',
      "undefined",
    ]);
  });
});

describe("reportError", () => {
  it("is a no-op before reportClientErrors", () => {
    harness.client.reportError(fail("early"));

    expect(harness.calls).toHaveLength(0);
  });

  it("reports with source manual after registration", () => {
    register({ release: "r1" });
    harness.client.reportError(fail("boundary"));

    expect(harness.calls[0]?.body).toMatchObject({ source: "manual", release: "r1" });
  });
});
