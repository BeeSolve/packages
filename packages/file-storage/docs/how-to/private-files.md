# How to: Serve Private Files

Private files live under the `private` prefix. The distribution requires a CloudFront signed URL for every request below it, your backend issues those URLs after its own authorization check.

## Prerequisites

- The construct and SDK from [Getting Started](./getting-started.md), with `cloudFront: { keyPairId, privateKey }` set in `createFileStorage`.

## Steps

### 1. Upload as private

```ts
const { identifier, uploadRequest } = await files.createUpload({
  filename: "contract.pdf",
  contentType: "application/pdf",
  size: 120_000,
  access: "private",
});
```

Store `access: "private"` next to the identifier. All later calls need it where they take an `access` argument.

### 2. Sign a view URL

```ts
const url = files.signPrivateUrl({ identifier, expiresInSeconds: 600 });
```

`expiresInSeconds` is 1 to 604800 and defaults to 3600. The signature covers exactly the returned URL, so the holder can open this one URL and nothing else. Images accept `mutations`, which become part of the signed URL:

```ts
const thumbnail = files.signPrivateUrl({
  identifier,
  mutations: [{ type: "fitWidth", width: 400, enlarge: false }],
});
```

Appending `&w=200` to that URL returns 403. Request a new signature for each size.

### 3. Allow any mutation (optional)

For responsive layouts where the browser picks the size, sign a wildcard:

```ts
const base = files.signPrivateUrl({ identifier, allowAnyMutation: true });
```

The policy covers `{baseUrl}/private/{identifier}*`. The holder can request every mutation of this file until expiry, each one costing an optimizer invocation the first time. Keep the expiry short.

### 4. Offer a download

```ts
const download = await files.signDownloadUrl({
  identifier,
  access: "private",
  filename: "Contract 2026.pdf",
  expiresInSeconds: 120,
});
```

This is an S3 presigned `GET` with `Content-Disposition: attachment` and the given filename. It works for any file type, bypasses CloudFront and defaults to 60 seconds. It stops working when the temporary credentials that signed it expire, use a short expiry.

### 5. Rotate the key

A key group holds up to 5 public keys, and the SDK signs with `keyPairId`.

1. Create the new key pair and a `PublicKey` for it.
2. Pass both public keys in `publicKeys` and deploy. Both can now validate signatures.
3. Switch `cloudFront.keyPairId` and `privateKey` in the backend to the new pair. `storage.keyPairId` is the id of the first key in `publicKeys`, so put the new key first if you read it from there.
4. When URLs signed with the old key have expired, remove the old key from `publicKeys` and deploy.

The generated key pair (no `publicKeys`) is not rotated by deploys. To rotate it, switch to explicit `publicKeys` first.

## Common Pitfalls

- **403 on a valid-looking URL**: the URL expired, the query string was changed, the backend signs with a key that is not in the key group, or the file does not exist. A missing private file that is not an image answers 403 as well, S3 does not reveal whether it exists. A missing image answers 404.
- **Deleted files are still served**: deleting the object does not purge CloudFront. A cached copy remains reachable with a valid signature until its cache entry expires. Create an invalidation for the path when it matters.
- **Revoking one URL**: not possible before it expires, except by rotating the key. Use short expiries for sensitive files.
- **`"cloudFront" settings ... are required`**: `createFileStorage` was called without `cloudFront`. `signPrivateUrl` is the only function that needs it.
- **Mutations on a PDF**: `signPrivateUrl` throws for identifiers other than `jpg`, `jpeg`, `png` and `webp` when `mutations` is not empty.

## See Also

- [Getting Started](./getting-started.md)
- [Upload Notifications](./upload-notifications.md)
