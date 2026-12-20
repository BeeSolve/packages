import { describe, expect, it } from "bun:test";

import { parseCliArgs } from "../src/cli.ts";

describe("parseCliArgs", () => {
  it("parses serve with defaults", () => {
    expect(parseCliArgs(["serve", "--stack", "Dev", "--folder", "./public"])).toEqual({
      command: "serve",
      options: {
        stack: "Dev",
        folder: "./public",
        profile: undefined,
        region: undefined,
        concurrency: 4,
        rotate: false,
        force: false,
      },
    });
  });

  it("parses every option", () => {
    const parsed = parseCliArgs([
      "serve",
      "--stack=Dev",
      "--folder=./public",
      "--profile",
      "work",
      "--region",
      "eu-west-1",
      "--concurrency",
      "8",
      "--rotate",
      "--force",
    ]);

    expect(parsed).toEqual({
      command: "serve",
      options: {
        stack: "Dev",
        folder: "./public",
        profile: "work",
        region: "eu-west-1",
        concurrency: 8,
        rotate: true,
        force: true,
      },
    });
  });

  it("shows help without arguments and with --help", () => {
    expect(parseCliArgs([])).toEqual({ command: "help" });
    expect(parseCliArgs(["--help"])).toEqual({ command: "help" });
    expect(parseCliArgs(["serve", "-h"])).toEqual({ command: "help" });
  });

  it("reports missing and invalid arguments", () => {
    expect(parseCliArgs(["serve", "--folder", "x"])).toEqual({
      command: "error",
      message: "--stack is required",
    });
    expect(parseCliArgs(["serve", "--stack", "x"])).toEqual({
      command: "error",
      message: "--folder is required",
    });
    expect(parseCliArgs(["deploy"])).toMatchObject({ command: "error" });
    expect(
      parseCliArgs(["serve", "--stack", "x", "--folder", "y", "--concurrency", "0"]),
    ).toMatchObject({
      command: "error",
    });
    expect(parseCliArgs(["serve", "--unknown"])).toMatchObject({ command: "error" });
  });
});
