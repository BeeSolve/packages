import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";

import { esmBuildSync } from "../src/esbuildBuild";
import { Nodejs26Function } from "../src/nodejs26Function";

describe("Nodejs26Function", () => {
  let prebuiltDir: string;

  beforeAll(() => {
    prebuiltDir = mkdtempSync(join(tmpdir(), "cdk-fn26-test-"));
    writeFileSync(join(prebuiltDir, "index.mjs"), "export const handler = async () => {};");
  });

  test("uses the Node.js 26 runtime on ARM64 with JSON logging", () => {
    const stack = new Stack(new App(), "TestStack");
    new Nodejs26Function(stack, "Fn", { entry: `${prebuiltDir}/`, handler: "index.handler" });
    Template.fromStack(stack).hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs26.x",
      Architectures: ["arm64"],
      LoggingConfig: { LogFormat: "JSON" },
    });
  });

  test("throws when using prebuilt entry without a handler", () => {
    const stack = new Stack(new App(), "TestStack");
    expect(() => {
      new Nodejs26Function(stack, "Fn", { entry: `${prebuiltDir}/` });
    }).toThrow('Missing "handler"');
  });
});

describe("dependency manifest", () => {
  let workingDir: string;
  let originalCwd: string;

  beforeAll(() => {
    originalCwd = process.cwd();
    workingDir = mkdtempSync(join(tmpdir(), "cdk-manifest-test-"));
    const dependencyDir = join(workingDir, "node_modules", "@scope", "dep");
    mkdirSync(dependencyDir, { recursive: true });
    writeFileSync(
      join(dependencyDir, "package.json"),
      JSON.stringify({ name: "@scope/dep", version: "1.2.3", main: "index.js" }),
    );
    writeFileSync(join(dependencyDir, "index.js"), "module.exports = { value: 42 };");
    writeFileSync(
      join(workingDir, "handler.ts"),
      `import dep from "@scope/dep";\nexport const handler = async () => dep.value;\n`,
    );
  });

  test("writes package-lock.json with bundled packages to the output root", () => {
    process.chdir(workingDir);
    try {
      const outDir = join(workingDir, "out");
      esmBuildSync({ entryPoints: [join(workingDir, "handler.ts")], outDir, target: "node26" });

      const lockPath = join(outDir, "package-lock.json");
      expect(existsSync(lockPath)).toBe(true);
      const lock = JSON.parse(readFileSync(lockPath, "utf-8"));
      expect(lock.lockfileVersion).toBe(3);
      expect(lock.packages["node_modules/@scope/dep"]).toEqual({ version: "1.2.3" });
      expect(lock.packages[""].dependencies).toEqual({ "@scope/dep": "1.2.3" });
    } finally {
      process.chdir(originalCwd);
    }
  });
});
