import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";

const consumers = [
  "analytics-dashboard",
  "dmarc-dashboard",
  "service-email-dashboard",
  "samples",
  "client-errors",
];

const dependencyFields = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

describe("graffiti single source", () => {
  for (const directory of consumers) {
    const packageJsonUrl = new URL(`../../${directory}/package.json`, import.meta.url);
    if (!existsSync(packageJsonUrl)) continue;

    it(`${directory} does not list @drop-in/graffiti`, async () => {
      const packageJson: Record<string, Record<string, string> | undefined> =
        await Bun.file(packageJsonUrl).json();

      for (const field of dependencyFields) {
        expect(Object.keys(packageJson[field] ?? {})).not.toContain("@drop-in/graffiti");
      }
    });
  }

  it("is imported only by the kit's graffiti.ts", async () => {
    const glob = new Bun.Glob("**/*.{ts,svelte,js,css}");
    const offenders: Array<string> = [];

    for (const directory of consumers) {
      const root = new URL(`../../${directory}/`, import.meta.url).pathname;
      if (!existsSync(root)) continue;

      for await (const file of glob.scan({ cwd: root, absolute: true })) {
        if (/\/(node_modules|dist|build|\.svelte-kit)\//.test(file)) continue;
        if ((await Bun.file(file).text()).includes("@drop-in/graffiti")) offenders.push(file);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("is a dependency of the kit", async () => {
    const packageJson = await Bun.file(new URL("../package.json", import.meta.url)).json();

    expect(Object.keys(packageJson.dependencies)).toContain("@drop-in/graffiti");
  });
});
