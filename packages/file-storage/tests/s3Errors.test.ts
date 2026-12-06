import { describe, expect, it } from "bun:test";

import { isNotFound, isPreconditionFailed } from "../src/s3Errors";

function httpError(props: { name: string; statusCode: number }): Error {
  return Object.assign(new Error(props.name), {
    name: props.name,
    $metadata: { httpStatusCode: props.statusCode },
  });
}

describe("s3Errors", () => {
  it("detects not found by error name or status code", () => {
    expect(isNotFound(httpError({ name: "NotFound", statusCode: 404 }))).toBe(true);
    expect(isNotFound(httpError({ name: "NoSuchKey", statusCode: 404 }))).toBe(true);
    expect(isNotFound(new Error("x"))).toBe(false);
    expect(isNotFound(Object.assign(new Error("x"), { $metadata: { httpStatusCode: 404 } }))).toBe(
      true,
    );
    expect(isNotFound(httpError({ name: "AccessDenied", statusCode: 403 }))).toBe(false);
    expect(isNotFound("NotFound")).toBe(false);
  });

  it("detects a failed precondition by status code", () => {
    expect(isPreconditionFailed(httpError({ name: "PreconditionFailed", statusCode: 412 }))).toBe(
      true,
    );
    expect(isPreconditionFailed(httpError({ name: "NotFound", statusCode: 404 }))).toBe(false);
    expect(isPreconditionFailed(undefined)).toBe(false);
  });
});
