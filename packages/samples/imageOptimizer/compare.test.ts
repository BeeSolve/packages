import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const compare = join(import.meta.dir, "compare.ts");
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "compare-test-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function run(directory: string, images: Array<Record<string, unknown>>, schemaVersion = 2) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "a.png"), "same bytes");
  writeFileSync(join(directory, "timings.json"), JSON.stringify({ schemaVersion, images }));
}

function image(order: number, totalMs: number | undefined, extra: Record<string, unknown> = {}) {
  return {
    order,
    url: `/img-${order}.jpg`,
    pages: ["a.html"],
    accept: "image",
    valid: totalMs !== undefined,
    ...(totalMs === undefined
      ? { invalidReason: "x-cache is Hit from cloudfront, not a cache miss" }
      : { totalMs, headersMs: totalMs / 2 }),
    ...extra,
  };
}

async function compareDirectories(env: Record<string, string> = {}) {
  const output = join(root, "output");
  writeFileSync(output, "");
  const { GITHUB_STEP_SUMMARY: _summary, ...inherited } = Bun.env;
  const child = Bun.spawn(
    ["bun", compare, join(root, "base"), join(root, "cur"), join(root, "diff")],
    { env: { ...inherited, GITHUB_OUTPUT: output, ...env }, stdout: "pipe", stderr: "pipe" },
  );
  const stdout = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  return { stdout, outputs: readFileSync(output, "utf8") };
}

describe("compare.ts timings", () => {
  test("invalid samples are listed apart and never set regression", async () => {
    run(join(root, "base"), [image(0, 100), image(1, 100)]);
    run(join(root, "cur"), [image(0, 5000), image(1, undefined)]);
    const { stdout, outputs } = await compareDirectories({
      IMAGE_OPTIMIZER_TIMING_MIN_VALID_PERCENT: "50",
    });
    expect(stdout).toContain("### Invalid timing samples");
    expect(stdout).toContain("/img-1.jpg");
    expect(outputs).toContain("regression=false");
    expect(outputs).toContain("timings=ok");
  });

  test("a valid slow sample is flagged against the threshold", async () => {
    run(join(root, "base"), [image(0, 100)]);
    run(join(root, "cur"), [image(0, 5000)]);
    const { outputs } = await compareDirectories({ IMAGE_OPTIMIZER_TIMING_MAX_MS: "3000" });
    expect(outputs).toContain("regression=true");
  });

  test("a run where every sample is invalid is reported as degraded, without a regression", async () => {
    run(join(root, "base"), [image(0, 100)]);
    run(join(root, "cur"), [image(0, undefined), image(1, undefined)]);
    const { stdout, outputs } = await compareDirectories();
    expect(stdout).toContain("::warning::Only 0 of 2 timing samples are valid");
    expect(stdout).toContain("Timings degraded");
    expect(outputs).toContain("timings=degraded");
    expect(outputs).toContain("regression=false");
  });

  test("a schema 1 baseline is ignored and gives no deltas", async () => {
    run(join(root, "base"), [{ url: "/img-0.jpg", totalMs: 1 }], 1);
    run(join(root, "cur"), [image(0, 5000)]);
    const { stdout, outputs } = await compareDirectories({
      IMAGE_OPTIMIZER_TIMING_REGRESSION_PERCENT: "10",
    });
    expect(stdout).toContain("The baseline has no timings");
    expect(outputs).toContain("regression=false");
  });

  test("a schema 1 current run is reported as missing timings", async () => {
    run(join(root, "base"), [image(0, 100)]);
    run(join(root, "cur"), [{ url: "/img-0.jpg", totalMs: 1 }], 1);
    const { stdout, outputs } = await compareDirectories();
    expect(stdout).toContain("No timings recorded in the current run");
    expect(outputs).toContain("timings=missing");
  });

  test("the warm-up request is shown apart and not counted", async () => {
    run(join(root, "base"), [image(0, 100)]);
    run(join(root, "cur"), [image(0, 100)]);
    const file = join(root, "cur", "timings.json");
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    parsed.warmup = image(-1, 900, { url: "/warm.jpg?w=123" });
    writeFileSync(file, JSON.stringify(parsed));
    const { stdout } = await compareDirectories();
    expect(stdout).toContain("Warm-up request (throwaway URL `/warm.jpg?w=123`");
    expect(stdout.match(/\| \d+ \| a\.html \|/g)).toHaveLength(2);
  });
});
