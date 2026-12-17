import { describe, expect, mock, test } from "bun:test";

import { BadRequestError } from "../src/errors.ts";
import { signOut } from "../src/handlers/signOut.ts";

function signOutWith(redirectTo: unknown) {
  return signOut({
    headers: new Headers({ cookie: "__Host-SID=sid" }),
    requestBody: () => Promise.resolve({ redirectTo }),
    sessions: { delete: mock(() => Promise.resolve()) },
    events: { putEvents: mock(() => Promise.resolve()) },
  });
}

describe("redirectTo validation", () => {
  test.each(["/", "/dashboard", "/a/b?x=1#frag", "/a%20b", "/%09/host", "/%2F/host"])(
    "accepts %p and keeps it verbatim",
    async (redirectTo) => {
      const response = await signOutWith(redirectTo);

      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(redirectTo);
    },
  );

  test.each([
    "//host",
    "///host",
    "/\\host",
    "/\\/host",
    "\\host",
    "/\t/host",
    "/\n/host",
    "/\r/host",
    "/\u0000x",
    "https://evil.com",
    "evil.com",
    "",
  ])("rejects %p with BadRequestError", (redirectTo) => {
    return expect(signOutWith(redirectTo)).rejects.toBeInstanceOf(BadRequestError);
  });

  test("malformed percent sequences do not crash", () => {
    return expect(signOutWith("/%E0%A4%A")).resolves.toHaveProperty("status", 303);
  });

  test("non-string values are rejected", () => {
    return expect(signOutWith(42)).rejects.toBeInstanceOf(BadRequestError);
  });
});
