import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Metafile } from "esbuild";

interface WriteDependencyManifestProps {
  readonly metafile: Metafile;
  readonly outDir: string;
  readonly workingDir?: string;
}

interface BundledPackage {
  readonly name: string;
  readonly version: string;
}

interface LockPackage {
  readonly name?: string;
  readonly version: string;
}

const nodeModulesSegment = "node_modules/";

/**
 * Bundled dependencies are not present in the Lambda artifact, so scanners that inventory
 * dependencies from lockfiles (Amazon Inspector, Datadog) cannot see them.
 *
 * Writes `package-lock.json` to the root of `outDir`, listing the packages esbuild bundled into
 * the output. It contains only names and versions, so it is meant for scanners and inventory
 * tools, not for `npm ci` or `npm audit`.
 *
 * The idea and the file format follow the `bundledManifest` option of
 * [serverless-esbuild](https://github.com/floydspace/serverless-esbuild#dependency-manifest)
 * by Floyd Space and contributors (MIT). This is an independent implementation.
 */
export function writeDependencyManifest(props: WriteDependencyManifestProps): void {
  const workingDir = props.workingDir ?? process.cwd();
  const packages = collectBundledPackages({ metafile: props.metafile, workingDir });
  writeFileSync(join(props.outDir, "package-lock.json"), toPackageLock(packages));
}

function collectBundledPackages(props: {
  readonly metafile: Metafile;
  readonly workingDir: string;
}): Array<BundledPackage> {
  const roots = new Set<string>();
  for (const output of Object.values(props.metafile.outputs)) {
    for (const input of Object.keys(output.inputs)) {
      const root = toPackageRoot(input);
      if (root != null) {
        roots.add(root);
      }
    }
  }

  const packages: Record<string, BundledPackage> = {};
  for (const root of roots) {
    const bundled = readPackage({ root, workingDir: props.workingDir });
    packages[`${bundled.name}@${bundled.version}`] = bundled;
  }

  return Object.values(packages).sort(comparePackages);
}

function toPackageRoot(input: string): string | undefined {
  const normalized = input.replaceAll("\\", "/");
  const index = normalized.lastIndexOf(nodeModulesSegment);
  if (index === -1) {
    return undefined;
  }

  const afterModules = normalized.slice(index + nodeModulesSegment.length);
  const segments = afterModules.split("/");
  const nameLength = segments[0]?.startsWith("@") ? 2 : 1;
  const name = segments.slice(0, nameLength);
  if (name.length !== nameLength || name.some((segment) => segment === "")) {
    return undefined;
  }

  return `${normalized.slice(0, index + nodeModulesSegment.length)}${name.join("/")}`;
}

function readPackage(props: {
  readonly root: string;
  readonly workingDir: string;
}): BundledPackage {
  const manifestPath = resolve(props.workingDir, props.root, "package.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`Cannot read bundled package manifest at "${manifestPath}".`);
  }

  const manifest: { name?: unknown; version?: unknown } = JSON.parse(
    readFileSync(manifestPath, "utf-8"),
  );
  if (typeof manifest.name !== "string" || typeof manifest.version !== "string") {
    throw new Error(`Bundled package manifest "${manifestPath}" has no "name" or "version".`);
  }

  return { name: manifest.name, version: manifest.version };
}

function comparePackages(left: BundledPackage, right: BundledPackage): number {
  if (left.name !== right.name) {
    return left.name < right.name ? -1 : 1;
  }
  return left.version < right.version ? -1 : left.version > right.version ? 1 : 0;
}

function toPackageLock(packages: Array<BundledPackage>): string {
  const entries: Record<string, LockPackage> = {};
  const seenNames: Record<string, number> = {};

  for (const bundled of packages) {
    const depth = seenNames[bundled.name] ?? 0;
    seenNames[bundled.name] = depth + 1;
    const path = Array.from({ length: depth + 1 }, () => `node_modules/${bundled.name}`).join("/");
    entries[path] =
      depth === 0 ? { version: bundled.version } : { name: bundled.name, version: bundled.version };
  }

  const dependencies: Record<string, string> = {};
  for (const bundled of packages) {
    dependencies[bundled.name] ??= bundled.version;
  }

  return `${JSON.stringify(
    {
      name: "bundled-dependencies",
      version: "0.0.0",
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": { name: "bundled-dependencies", version: "0.0.0", dependencies },
        ...entries,
      },
    },
    null,
    2,
  )}\n`;
}
