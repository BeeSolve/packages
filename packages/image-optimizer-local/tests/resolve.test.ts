import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveLocalPath } from "../src/resolve.ts";

let root: string;
let folder: string;
let outside: string;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "image-local-resolve-")));
  folder = join(root, "public");
  outside = join(root, "outside");
  await mkdir(join(folder, "assets", "photos"), { recursive: true });
  await mkdir(join(folder, "assets", "folder.jpg"), { recursive: true });
  await mkdir(outside);
  await writeFile(join(folder, "cat.jpg"), "cat");
  await writeFile(join(folder, "assets", "photos", "dog.PNG"), "dog");
  await writeFile(join(folder, "assets", "notes.txt"), "notes");
  await writeFile(join(folder, "assets", "icon.svg"), "<svg/>");
  await writeFile(join(outside, "secret.jpg"), "secret");
  await symlink(join(folder, "cat.jpg"), join(folder, "inside-link.jpg"));
  await symlink(join(outside, "secret.jpg"), join(folder, "escape-link.jpg"));
  await symlink(outside, join(folder, "escape-dir"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("resolveLocalPath", () => {
  it("resolves a plain file with its content type and size", async () => {
    const result = await resolveLocalPath({ folder, path: "cat.jpg" });

    expect(result).toMatchObject({
      status: "ok",
      file: join(folder, "cat.jpg"),
      contentType: "image/jpeg",
      size: 3,
    });
  });

  it("resolves a nested file and treats the extension case-insensitively", async () => {
    const result = await resolveLocalPath({ folder, path: "assets/photos/dog.PNG" });

    expect(result).toMatchObject({
      status: "ok",
      file: join(folder, "assets", "photos", "dog.PNG"),
      contentType: "image/png",
    });
  });

  it("maps every served extension to its content type", async () => {
    const types: Record<string, string> = {
      "a.jpg": "image/jpeg",
      "a.jpeg": "image/jpeg",
      "a.png": "image/png",
      "a.webp": "image/webp",
      "a.gif": "image/gif",
      "a.WebP": "image/webp",
    };
    for (const [name, contentType] of Object.entries(types)) {
      await writeFile(join(folder, name), "x");
      expect(await resolveLocalPath({ folder, path: name })).toMatchObject({
        status: "ok",
        contentType,
      });
    }
  });

  it("answers missing for a file that does not exist, also below a file", async () => {
    expect(await resolveLocalPath({ folder, path: "nope.jpg" })).toEqual({ status: "missing" });
    expect(await resolveLocalPath({ folder, path: "cat.jpg/nested.jpg" })).toEqual({
      status: "missing",
    });
    expect(await resolveLocalPath({ folder, path: "nodir/nope.jpg" })).toEqual({
      status: "missing",
    });
  });

  it("rejects parent segments", async () => {
    for (const path of [
      "../outside/secret.jpg",
      "assets/../../outside/secret.jpg",
      "a/../cat.jpg",
    ]) {
      expect(await resolveLocalPath({ folder, path })).toEqual({ status: "rejected" });
    }
  });

  it("never serves a file outside the folder for an encoded parent segment", async () => {
    const result = await resolveLocalPath({ folder, path: "%2e%2e/outside/secret.jpg" });

    expect(result.status).not.toBe("ok");
  });

  it("rejects absolute paths, backslashes and NUL bytes", async () => {
    const absolute = join(outside, "secret.jpg");
    for (const path of [absolute, "/cat.jpg", "assets\\..\\cat.jpg", "cat.jpg\0.png", ""]) {
      expect(await resolveLocalPath({ folder, path })).toEqual({ status: "rejected" });
    }
  });

  it("follows a symlink whose target stays inside the folder", async () => {
    const result = await resolveLocalPath({ folder, path: "inside-link.jpg" });

    expect(result).toMatchObject({ status: "ok", file: join(folder, "cat.jpg") });
  });

  it("rejects a symlink to a file outside the folder", async () => {
    expect(await resolveLocalPath({ folder, path: "escape-link.jpg" })).toEqual({
      status: "rejected",
    });
  });

  it("rejects a file reached through a symlinked directory that leaves the folder", async () => {
    expect(await resolveLocalPath({ folder, path: "escape-dir/secret.jpg" })).toEqual({
      status: "rejected",
    });
  });

  it("answers missing for a directory that has an image extension", async () => {
    expect(await resolveLocalPath({ folder, path: "assets/folder.jpg" })).toEqual({
      status: "missing",
    });
  });

  it("rejects extensions that are not served, even when the file exists", async () => {
    for (const path of ["assets/notes.txt", "assets/icon.svg", "assets", "cat"]) {
      expect(await resolveLocalPath({ folder, path })).toEqual({ status: "rejected" });
    }
  });

  it("resolves against the real folder when the folder itself is a symlink", async () => {
    const link = join(root, "folder-link");
    await symlink(folder, link);

    const result = await resolveLocalPath({ folder: link, path: "cat.jpg" });

    expect(result).toMatchObject({ status: "ok", file: join(folder, "cat.jpg") });
  });
});
