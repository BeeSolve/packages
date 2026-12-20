import { describe, expect, it } from "bun:test";

import { ReportNotFoundError } from "@beesolve/dmarc-consumer/report";
import { isHttpError } from "@sveltejs/kit";

import { toRemoteError } from "../src/lib/server/httpErrors.ts";

function thrownBy(run: () => never): unknown {
  try {
    run();
  } catch (thrown) {
    return thrown;
  }
  throw new Error("Expected the function to throw");
}

describe("toRemoteError", () => {
  it("maps ReportNotFoundError to a 404 with its message", () => {
    const thrown = thrownBy(() =>
      toRemoteError(new ReportNotFoundError("example.com", "google.com", "r1")),
    );

    expect(isHttpError(thrown, 404)).toBe(true);
    expect(isHttpError(thrown) && thrown.body.message).toBe(
      "Report not found: example.com/google.com/r1",
    );
  });

  it("delegates other errors to the kit mapping", () => {
    const thrown = thrownBy(() => toRemoteError(new Error("boom")));

    expect(isHttpError(thrown, 500)).toBe(true);
  });
});
