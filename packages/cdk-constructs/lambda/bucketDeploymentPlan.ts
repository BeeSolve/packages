export interface ListedObject {
  readonly key: string;
  readonly size: number;
  readonly etag: string;
}

export interface Manifest {
  readonly files: Record<string, { readonly size: number; readonly md5: string }>;
}

/** Keys outside the kept release prefixes, including files from before releases were used. */
export function releaseKeysToDelete(props: {
  readonly keys: Array<string>;
  readonly releasesPrefix: string;
  readonly keepReleaseIds: Array<string>;
}): Array<string> {
  const keep = props.keepReleaseIds.map((releaseId) => `${props.releasesPrefix}${releaseId}/`);

  return props.keys.filter((key) => !keep.some((prefix) => key.startsWith(prefix)));
}

export function stagedKeysToDelete(props: {
  readonly objects: Array<ListedObject>;
  readonly current: Manifest;
  readonly previous: Manifest;
}): Array<string> {
  return props.objects
    .map(({ key }) => key)
    .filter((key) => props.current.files[key] == null && props.previous.files[key] == null);
}

/**
 * A multipart upload's ETag contains `-` and an SSE-KMS object's ETag is not the MD5, so the MD5
 * is compared only when `etagIsMd5` and the ETag is a single-part one.
 */
export function manifestProblems(props: {
  readonly manifest: Manifest;
  readonly objects: Array<ListedObject>;
  readonly etagIsMd5: boolean;
}): Array<string> {
  const byKey: Record<string, ListedObject> = {};
  for (const object of props.objects) byKey[object.key] = object;

  return Object.entries(props.manifest.files).flatMap(([key, expected]) => {
    const actual = byKey[key];
    if (actual == null) return [`${key}: missing`];
    if (actual.size !== expected.size) {
      return [`${key}: size ${actual.size}, expected ${expected.size}`];
    }
    if (props.etagIsMd5 && !actual.etag.includes("-") && actual.etag !== expected.md5) {
      return [`${key}: ETag ${actual.etag}, expected ${expected.md5}`];
    }

    return [];
  });
}
