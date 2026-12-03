# How to: React to Finished Uploads

The bucket sends `Object Created` events to EventBridge. A single `PUT` and a completed multipart upload each produce exactly one event, parts do not.

## Prerequisites

- The construct from [Getting Started](./getting-started.md).
- A Lambda function, queue or other EventBridge target.

## Steps

### 1. Add the rule

```ts
import { LambdaFunction } from "aws-cdk-lib/aws-events-targets";

storage.onUploaded("PrivateUploaded", {
  target: new LambdaFunction(onUploadedFunction),
  access: "private",
});
```

`onUploaded(id, { target, access? })` returns a `Rule`. Without `access` it matches both prefixes. The rule matches keys by the prefixes configured on the construct.

### 2. Parse the event

```ts
import { parseUploadedEvent } from "@beesolve/file-storage";

export async function handler(event: unknown): Promise<void> {
  const file = parseUploadedEvent({ event });
  if (file == null) return;
  await markUploaded({ identifier: file.identifier, size: file.size });
}
```

`UploadedFile` is `{ identifier, access, size, etag }`. `parseUploadedEvent` returns `undefined` for keys that are not file-storage identifiers and throws when the event itself is malformed. Pass `prefixes` when the construct uses non-default prefixes.

### 3. Persist the image dimensions

`generateUrl` from `@beesolve/image-optimizer` stays pure and cannot look at the file. It needs the size of the original (`source: { width, height }`) to resolve a `rect` that follows a size mutation. Read it once in the handler and store it next to the upload status:

```ts
import { parseUploadedEvent } from "@beesolve/file-storage";

export async function handler(event: unknown): Promise<void> {
  const file = parseUploadedEvent({ event });
  if (file == null) return;
  const dimensions = await files.readImageDimensions({
    identifier: file.identifier,
    access: file.access,
  });
  await markUploaded({
    identifier: file.identifier,
    size: file.size,
    width: dimensions?.width,
    height: dimensions?.height,
  });
}
```

Later, pass the stored values to `generateUrl`:

```ts
import { generateUrl } from "@beesolve/image-optimizer";

const url = generateUrl({
  baseUrl: `https://${process.env.DISTRIBUTION_DOMAIN}`,
  assetsPathPrefix: "public",
  path: identifier,
  mutations: [
    { type: "fitBox", width: 800, height: 800 },
    { type: "rect", x: 10, y: 10, width: 200, height: 200 },
  ],
  source: { width: record.width, height: record.height },
});
```

`publicUrl` and `signPrivateUrl` accept the same `source`, so pass it there to resolve a `rect` after a size mutation (`signPrivateUrl` also adds the CloudFront signature). Without `source` such a chain throws.

`readImageDimensions` returns `undefined` for non-images, so store nothing in that case. JPEG sizes already include the EXIF orientation. The call reads at most 1 MiB, writes nothing to S3 and throws `File not found` when the object is gone. The `packages/samples/fileStorage` sample stores the size in its notification Lambda and passes it as `source` for a `rect` variant.

### 4. Make the handler idempotent

Delivery is at least once, so the same event can arrive twice. Write the result with a conditional update keyed by `identifier`, or an operation that gives the same result when repeated.

## What the Event Does Not Contain

- No content type, filename or uploading user. Look them up in your own record by `identifier`.
- A multipart upload has an `etag` ending in `-{partCount}`, it is not an MD5 of the content.
- It does not tell you whether the upload was expected. Compare `identifier` against the uploads your backend created, and compare `size` with what you announced.

## Common Pitfalls

- **Duplicate construct id**: each `onUploaded` call needs its own `id`.
- **`undefined` for a valid upload**: the construct and `parseUploadedEvent` use different prefixes. Pass the same `prefixes` as `createFileStorage`.
- **Ordering**: events can arrive out of order and after the user already left the page. Do not assume the record exists in a particular state.

## See Also

- [Large Files](./large-files.md)
- [Getting Started](./getting-started.md)
