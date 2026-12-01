import { describe, expect, it } from "bun:test";

import packageJson from "../package.json";

describe("package", () => {
  it("exposes the root, client and cdk entry points", () => {
    expect(Object.keys(packageJson.exports)).toEqual([".", "./client", "./cdk", "./package.json"]);
  });
});
