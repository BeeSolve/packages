import { describe, expect, test } from "bun:test";

import {
  manifestProblems,
  releaseKeysToDelete,
  stagedKeysToDelete,
} from "../lambda/bucketDeploymentPlan";

describe("releaseKeysToDelete", () => {
  test("keeps the current and previous release and deletes older ones and root files", () => {
    expect(
      releaseKeysToDelete({
        keys: [
          "releases/new/index.html",
          "releases/old/index.html",
          "releases/older/index.html",
          "releases/older/assets/app.js",
          "index.html",
          "releases/newer-than-nothing/index.html",
        ],
        releasesPrefix: "releases/",
        keepReleaseIds: ["new", "old"],
      }),
    ).toEqual([
      "releases/older/index.html",
      "releases/older/assets/app.js",
      "index.html",
      "releases/newer-than-nothing/index.html",
    ]);
  });

  test("does not treat a release id as a prefix of a longer one", () => {
    expect(
      releaseKeysToDelete({
        keys: ["releases/abc/index.html", "releases/abcd/index.html"],
        releasesPrefix: "releases/",
        keepReleaseIds: ["abc", "abc"],
      }),
    ).toEqual(["releases/abcd/index.html"]);
  });
});

describe("stagedKeysToDelete", () => {
  const file = { size: 1, md5: "x" };

  test("deletes only files in neither the current nor the previous manifest", () => {
    expect(
      stagedKeysToDelete({
        objects: ["a.js", "b.js", "c.js"].map((key) => ({ key, size: 1, etag: "x" })),
        current: { files: { "a.js": file } },
        previous: { files: { "b.js": file } },
      }),
    ).toEqual(["c.js"]);
  });
});

describe("manifestProblems", () => {
  const manifest = { files: { "a.js": { size: 3, md5: "abc" } } };

  test("accepts a matching object", () => {
    expect(
      manifestProblems({
        manifest,
        objects: [{ key: "a.js", size: 3, etag: "abc" }],
        etagIsMd5: true,
      }),
    ).toEqual([]);
  });

  test("reports missing files, wrong sizes and wrong MD5", () => {
    expect(manifestProblems({ manifest, objects: [], etagIsMd5: true })).toEqual(["a.js: missing"]);
    expect(
      manifestProblems({
        manifest,
        objects: [{ key: "a.js", size: 4, etag: "abc" }],
        etagIsMd5: true,
      }),
    ).toEqual(["a.js: size 4, expected 3"]);
    expect(
      manifestProblems({
        manifest,
        objects: [{ key: "a.js", size: 3, etag: "zzz" }],
        etagIsMd5: true,
      }),
    ).toEqual(["a.js: ETag zzz, expected abc"]);
  });

  test("skips the MD5 for multipart ETags and buckets whose ETag is not the MD5", () => {
    expect(
      manifestProblems({
        manifest,
        objects: [{ key: "a.js", size: 3, etag: "zzz-2" }],
        etagIsMd5: true,
      }),
    ).toEqual([]);
    expect(
      manifestProblems({
        manifest,
        objects: [{ key: "a.js", size: 3, etag: "zzz" }],
        etagIsMd5: false,
      }),
    ).toEqual([]);
  });
});
