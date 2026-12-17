import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { APIGatewayProxyResult, APIGatewayProxyResultV2 } from "aws-lambda";

import { protectFetch, protectHandler } from "../runtime";
import { originTokenEnvVar } from "../shared";

const token = "secret-token-value";

let originalToken: string | undefined;

beforeEach(() => {
  originalToken = process.env[originTokenEnvVar];
});

afterEach(() => {
  if (originalToken == null) {
    delete process.env[originTokenEnvVar];
    return;
  }
  process.env[originTokenEnvVar] = originalToken;
});

describe("protectFetch", () => {
  const protectedFetch = () => protectFetch(async () => new Response("ok", { status: 200 }));

  it("delegates to the inner handler when the header matches", async () => {
    process.env[originTokenEnvVar] = token;
    const response = await protectedFetch()(
      new Request("https://lambda/", { headers: { "x-origin-token": token } }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  });

  it("rejects with 403 and no-store when the header is missing", async () => {
    process.env[originTokenEnvVar] = token;
    const response = await protectedFetch()(new Request("https://lambda/"));
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects with 403 when the token is wrong", async () => {
    process.env[originTokenEnvVar] = token;
    const response = await protectedFetch()(
      new Request("https://lambda/", { headers: { "x-origin-token": "wrong" } }),
    );
    expect(response.status).toBe(403);
  });

  it("throws at init when the env var is unset", () => {
    delete process.env[originTokenEnvVar];
    expect(() => protectedFetch()).toThrow("ORIGIN_TOKEN");
  });

  it("throws at init when the env var is an empty string", () => {
    process.env[originTokenEnvVar] = "";
    expect(() => protectedFetch()).toThrow("ORIGIN_TOKEN");
  });
});

describe("protectHandler", () => {
  const protectedHandler = () => protectHandler(async () => ({ statusCode: 200, body: "ok" }));
  const context = {};

  it("delegates when the lowercase header key matches", async () => {
    process.env[originTokenEnvVar] = token;
    const result = await protectedHandler()({ headers: { "x-origin-token": token } }, context);
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe("ok");
  });

  it("delegates when the header key differs only by case", async () => {
    process.env[originTokenEnvVar] = token;
    const result = await protectedHandler()({ headers: { "X-Origin-Token": token } }, context);
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe("ok");
  });

  it("rejects with 403 and no-store when the header is missing", async () => {
    process.env[originTokenEnvVar] = token;
    const result = await protectedHandler()({ headers: {} }, context);
    expect(result.statusCode).toBe(403);
    expect("headers" in result ? result.headers?.["cache-control"] : undefined).toBe("no-store");
    expect(result.body).toBe("");
  });

  it("rejects with 403 when the token is wrong", async () => {
    process.env[originTokenEnvVar] = token;
    const result = await protectedHandler()({ headers: { "x-origin-token": "wrong" } }, context);
    expect(result.statusCode).toBe(403);
  });

  it("throws at init when the env var is unset", () => {
    delete process.env[originTokenEnvVar];
    expect(() => protectedHandler()).toThrow("ORIGIN_TOKEN");
  });

  it("throws at init when the env var is an empty string", () => {
    process.env[originTokenEnvVar] = "";
    expect(() => protectedHandler()).toThrow("ORIGIN_TOKEN");
  });
});

describe("protectHandler with a v1 | v2 union result", () => {
  const protectedUnion = () =>
    protectHandler(async (): Promise<APIGatewayProxyResult | APIGatewayProxyResultV2> => ({
      statusCode: 200,
      body: "ok",
    }));
  const context = {};

  it("delegates and preserves the inner union result when the token matches", async () => {
    process.env[originTokenEnvVar] = token;
    const result = await protectedUnion()({ headers: { "x-origin-token": token } }, context);
    expect(typeof result === "object" && "statusCode" in result ? result.statusCode : null).toBe(
      200,
    );
  });

  it("rejects with 403 when the token is missing", async () => {
    process.env[originTokenEnvVar] = token;
    const result = await protectedUnion()({ headers: {} }, context);
    expect(typeof result === "object" && "statusCode" in result ? result.statusCode : null).toBe(
      403,
    );
  });
});
