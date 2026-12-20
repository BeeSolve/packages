import { describe, expect, it } from "bun:test";

import * as v from "valibot";

import { returnToSchema } from "../src/server/httpErrors.ts";

describe("returnToSchema", () => {
  it("accepts a plain path", () => {
    expect(v.safeParse(returnToSchema, "/users").success).toBe(true);
  });

  it.each(["/\t/evil.example", "//evil.example", "/\\evil.example", "/a\nb", "/a\\b", "users"])(
    "rejects %j",
    (value) => {
      expect(v.safeParse(returnToSchema, value).success).toBe(false);
    },
  );
});
