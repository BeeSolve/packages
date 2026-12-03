# File Storage (`@beesolve/file-storage`)

## Status: All tasks done. `@beesolve/file-storage@0.0.0` is published and the Trusted Publisher is registered (trust id d256ce28-5346-4f7f-a5f2-19b650f07e17)

Verified 2026-12-01 in `shared-dev`: `SamplesFileStorage` deployed in two passes (placeholder `SAMPLES_FILE_STORAGE_FRONTEND_URI`, then the real CloudFront URL), `verify:fileStorage` 18 of 18 passed, `verify:fileStorage:browser` passed (single and 17 MiB multipart upload from Chrome, ETag readable, status "uploaded and confirmed"), stack destroyed. The `edge-lambda-stack-c8d80118...` stack in us-east-1 is in `DELETE_FAILED` (replicated Lambda@Edge function, CloudFront needs hours to drop the replicas), rerun `bun run integ:fileStorage:destroy` later and delete the `/aws/lambda/us-east-1.edge-lambda-stack-...` log groups by hand. No public keys or key groups were left in the account.

Addition 2026-12-03: `readImageDimensions` (ADR-007) was added to `createFileStorage` so consumers can pass `source` to `generateUrl` for `rect` chains. Not verified against the deployed `SamplesFileStorage`. `publicUrl` and `signPrivateUrl` do not forward `source` yet, see Future Work.

Deviations from the plan as written (the implementation and the ADRs are authoritative):

- ADR numbers: the prefix ADR is `packages/image-optimizer/docs/adr-014-multiple-prefixes-and-viewer-restriction.md` (`adr-009` was taken).
- Expiry follows the Task 2 corrections: single PUT default derives from `size` (1 MiB/s, 60 to 604800, 3600 without `size`), multipart part URLs default to 300 s, `createUpload` signs `content-type`.
- The prop types of `createUpload`, the multipart calls and the URL signers are inferred from their Valibot schemas (`v.InferInput`), so the "Types and Schemas" block above is the shape, not the source. `file-storage/tsconfig.json` sets `isolatedDeclarations: false` for that.
- `createFileStorage` exposes `signPrivateUrl` and `signDownloadUrl` with the props types exported from `urls.ts`.
- The kit-on-lambda packages (`analytics-dashboard`, `dmarc-dashboard`, `service-email-dashboard`, `samples`) are pinned to `typescript ~6.0.3` again, SvelteKit 3 needs the TypeScript compiler API that TypeScript 7 does not provide.
- Task 3 regression found and fixed on 2026-12-01: the first prefix commit had been written against the pre-#132 versions of `cdk.ts`, `src/config.ts`, `src/environment.ts`, `src/fetchHandler.ts`, the README and tests, and removed animation limits, `reservedConcurrentExecutions`, `gif` behaviors, the query allow list and the `native` option. The prefix change was re-applied with a three-way merge on top of main, so main's features are back.

## Problem Statement

Applications that let users upload files (images, PDFs, videos) need three things that are individually small but must agree with each other: a safe way to upload straight to S3, a way to serve the files back (publicly or only to authorized users), and, for images, on-the-fly mutation through `@beesolve/image-optimizer`.

This plan creates a standalone package, `@beesolve/file-storage`, that provides:

1. A server-side SDK, used inside the consumer's own authenticated backend (no HTTP endpoint is shipped, the consumer's backend is already secured). It creates presigned upload requests (single PUT, and multipart for large files), builds URLs for public files, and signs URLs for private files.
2. A browser helper (`./client`, dependency-free) that performs the upload from a presigned request and reports progress.
3. A CDK construct (`./cdk`) that creates one private S3 bucket with a `public/` and a `private/` prefix, a CloudFront key group for private files, and wires a single `ImageOptimizer` over both prefixes. Images under either prefix can be mutated with the optimizer URL protocol, every other file type is passed through CloudFront from S3.
4. A deployed sample with a frontend uploader that shows the flow end to end.

`public` and `private` are only CloudFront behaviors over a bucket with all public access blocked. Public means "no signature required", private means "CloudFront requires a signed URL".

This plan also extends `@beesolve/image-optimizer` (version `0.0.0`, not published yet) so one `ImageOptimizer` can serve several path prefixes with a different viewer restriction per prefix.

This plan does NOT implement ADR-005 of the image optimizer. That ADR is about remote (third-party) image sources and an HMAC signature that stops other sites from using the owner's distribution as a free image proxy. It stays deferred and separate. Private-file access here uses CloudFront signed URLs, which is a different mechanism for a different threat (who may read a file).

## Architecture / Approach

### Identifiers and key layout

- The identifier is the only id callers see: `${randomPart}.${extension}`, where `randomPart = crypto.randomBytes(32).toString("base64url")` (43 characters) is an internal detail.
- The extension is part of the identifier. The extension is required because the image optimizer routes by path pattern with extensions (`/prefix/*.jpg` and so on, see `imagePathPatterns` in `packages/image-optimizer/cdk.ts`). Without an extension CloudFront cannot tell an image from a video and every file would have to pass through the Lambda.
- Extension source: a built-in table from content type (`image/jpeg` -> `jpg`, `image/png`, `image/webp`, `image/gif`, `application/pdf`, `video/mp4`, ...). When the content type is not in the table, use the lowercase extension of the filename if it matches `^[a-z0-9]{1,10}$`, otherwise `bin`. The content type always wins over the filename.
- S3 key: `public/${identifier}` or `private/${identifier}` (prefixes configurable, defaults `public` and `private`).
- The caller persists `identifier` and `access`. The identifier does not encode access.

### Types and Schemas

```ts
export const accessLevels = ["public", "private"] as const;
export type Access = (typeof accessLevels)[number];

export interface CreateUploadProps {
  filename: string;
  contentType: string;
  /** @default "public" */
  access?: Access;
  /** 1 to 604800. @default 60 */
  expiresInSeconds?: number;
  /** When set, `Content-Length` is signed and the upload must have exactly this size. */
  size?: number;
}

export interface UploadRequest {
  url: string;
  httpMethod: "PUT";
  headers: Record<string, string>;
}

export interface CreateUploadResult {
  identifier: string;
  uploadRequest: UploadRequest;
}

export interface CreateMultipartUploadProps {
  filename: string;
  contentType: string;
  access?: Access;
  /** Required, the number of parts is derived from it. */
  size: number;
  /** Time window in which each part request must START. 1 to 604800. @default 60 */
  expiresInSeconds?: number;
  /** How many part URLs are returned immediately, the rest come from `signUploadParts`. @default 10 */
  initialParts?: number;
  /** At least 5 MiB. Raised automatically so the part count stays at or below 10000. @default 8 MiB */
  partSizeBytes?: number;
}

export interface MultipartPart {
  partNumber: number;
  url: string;
  /** Byte range of the file that belongs to this part, end exclusive. */
  start: number;
  end: number;
}

export interface CreateMultipartUploadResult {
  identifier: string;
  uploadId: string;
  partSizeBytes: number;
  partCount: number;
  /** The first `initialParts` parts. */
  parts: Array<MultipartPart>;
}

export interface SignUploadPartsProps {
  identifier: string;
  access: Access;
  uploadId: string;
  size: number;
  partSizeBytes: number;
  partNumbers: Array<number>;
  /** @default 60 */
  expiresInSeconds?: number;
}

export interface CompleteMultipartUploadProps {
  identifier: string;
  access: Access;
  uploadId: string;
  parts: Array<{ partNumber: number; etag: string }>;
}
```

### Public API Surface

Server SDK (`"."`), every function takes injected clients and a settings object, nothing reads environment variables:

```ts
export function createFileStorage(props: FileStorageProps): FileStorage;

export interface FileStorageProps {
  s3: S3Client;
  bucketName: string;
  /** Origin of the distribution, for example `https://xyz.cloudfront.net`. */
  baseUrl: string;
  /** Prefix the optimizer is routed under for each access level. @default { public: "public", private: "private" } */
  prefixes?: { public: string; private: string };
  /** Needed for private URLs only. */
  cloudFront?: { keyPairId: string; privateKey: string };
  /** Content types served `inline`. Everything else is stored with `attachment`. Default list in `contentTypes.ts`. */
  inlineContentTypes?: ReadonlyArray<string>;
  /** Restrict uploads to these types (exact or `type/*`). @default undefined, any type */
  allowedContentTypes?: ReadonlyArray<string>;
}

export interface FileStorage {
  createUpload(props: CreateUploadProps): Promise<CreateUploadResult>;
  createMultipartUpload(props: CreateMultipartUploadProps): Promise<CreateMultipartUploadResult>;
  completeMultipartUpload(props: CompleteMultipartUploadProps): Promise<void>;
  abortMultipartUpload(props: {
    identifier: string;
    access: Access;
    uploadId: string;
  }): Promise<void>;
  /** Fresh part URLs for the given part numbers, for parts that start late or are retried after their URL expired. */
  signUploadParts(props: SignUploadPartsProps): Promise<Array<MultipartPart>>;
  /** Unsigned CloudFront URL, with optimizer mutations for images. */
  publicUrl(props: { identifier: string; mutations?: ReadonlyArray<Mutation> }): string;
  /**
   * CloudFront signed URL for a private file, mutations allowed for images.
   * By default the policy covers exactly the returned URL. `allowAnyMutation: true` signs a
   * wildcard policy (`.../private/{identifier}*`) so the holder can request any mutation.
   */
  signPrivateUrl(props: SignPrivateUrlProps): string;
  /** S3 presigned GET with `Content-Disposition: attachment`, bypasses CloudFront, any file type. */
  signDownloadUrl(props: SignDownloadUrlProps): Promise<string>;
}
```

Browser helper (`"./client"`, no AWS SDK, no Node imports):

```ts
export function uploadFile(props: {
  file: Blob;
  uploadRequest: UploadRequest;
  onProgress?: (progress: { loaded: number; total: number }) => void;
  signal?: AbortSignal;
}): Promise<void>;

export function uploadFileMultipart(props: {
  file: Blob;
  upload: CreateMultipartUploadResult;
  signParts: (partNumbers: Array<number>) => Promise<Array<MultipartPart>>;
  /** @default 4 */
  concurrency?: number;
  onProgress?: (progress: { loaded: number; total: number }) => void;
  signal?: AbortSignal;
}): Promise<Array<{ partNumber: number; etag: string }>>;
```

CDK (`"./cdk"`):

```ts
export class FileStorage extends Construct {
  readonly bucket: Bucket;
  readonly optimizer: ImageOptimizer;
  readonly keyGroup: KeyGroup;
  readonly privateKeySecret?: ISecret;
}
```

### Cross-Package Dependencies

- `@beesolve/image-optimizer` (`workspace:^`): `ImageOptimizer`, `createImageOptimizerDistribution` (construct), `generateUrl` and `Mutation` (SDK). This package is extended in Task 3.
- `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/cloudfront-signer` (add to the catalog, peer dependencies of the SDK so the consumer's version is used).
- `aws-cdk-lib`, `constructs` (peer dependencies of `./cdk`).
- `@beesolve/lambda-keep-active` only through `ImageOptimizer` props (optional).

### CDK Constructs

`FileStorage` creates:

- A private bucket (`BLOCK_ALL`, S3-managed encryption, `enforceSSL`) with CORS (`PUT`, `GET`, `HEAD`; allowed origins from the required `allowedOrigins` prop; allowed headers `*`; exposed headers `ETag` so the browser can read part ETags) and a lifecycle rule `abortIncompleteMultipartUploadAfter: 7 days`.
- A CloudFront `KeyGroup` with one or more `PublicKey`s. Default: a custom resource (Node.js Lambda) generates an RSA 2048 key pair at deploy time, registers the public key and stores the private key in a Secrets Manager secret (`privateKeySecret`). Alternative: `publicKeys` prop to bring your own, then no secret is created. Multiple keys in the group allow rotation.
- One `ImageOptimizer` over the bucket with two prefixes: `public` (no restriction) and `private` (`trustedKeyGroups: [keyGroup]`). Props of the optimizer (size buckets, memory, `keepActive`, and so on) pass through as `optimizer` props.
- A `ResponseHeadersPolicy` with `X-Content-Type-Options: nosniff` applied to the non-image S3 behaviors of both prefixes (image behaviors get the same header from the Lambda, verify in Task 3).
- S3 event notifications to EventBridge (`eventBridgeEnabled: true` on the bucket). `onUploaded(id, props)` adds an EventBridge `Rule` for `Object Created` events of this bucket, filtered by key prefix (`public/`, `private/` or both), with the target the consumer passes (typically a Lambda). Single PUT and completed multipart uploads both produce `Object Created`.
- No upload endpoint and no HTTP API. The consumer's backend calls the SDK.

### Key Design Decisions

- **SDK, not an endpoint.** Presigning is local crypto with credentials, it needs no Lambda. The consumer's backend is already authenticated, so we do not ship an auth surface (no API key, no IAM function URL, no authorizer). This also removes the OAC/Authorization header conflict.
- **Extension in the identifier** (see above) so CloudFront can route images to the optimizer and everything else to S3.
- **One bucket, one `ImageOptimizer`.** The optimizer already keys intermediates by source key and ETag, and the buckets are private anyway. Two prefixes are two CloudFront behaviors, not two storage systems.
- **Private files use CloudFront signed URLs (trusted key group).** Native, expiry enforced by CloudFront, no edge code, no KeyValueStore, no SigV4A. The edge only needs the public key. The private key lives in Secrets Manager and is loaded by the consumer's backend. Signature query parameters are not in the optimizer cache policy allow list, so one cached image is shared between all valid signatures, and the signature is validated before the cache lookup. Verified in Task 2: CloudFront validates the signature before our viewer-request function runs, so the function dropping the signature parameters is harmless, and no fallback is needed.
- **Exact-URL policy by default.** `signPrivateUrl` signs exactly the mutated URL it returns. A holder cannot request other sizes. `allowAnyMutation: true` opts into a wildcard policy.
- **Download of private files can bypass CloudFront** with an S3 presigned GET (`response-content-disposition: attachment`). Viewing and mutating an image goes through CloudFront.
- **Single PUT does not require `size`.** Uploads are not size-limited by default (S3 limit is 5 GiB for a single PUT). `Content-Type` is only enforced when the presigner is called with `signableHeaders: new Set(["content-type"])` (Task 2). When `size` is passed, `Content-Length` is signed and S3 rejects any other length. Multipart (`createMultipartUpload`) requires `size` because the part count depends on it.
- **Multipart is part of this plan** because single PUT stops at 5 GiB and is fragile for large files. Completion needs credentials, so `completeMultipartUpload` and `abortMultipartUpload` are SDK calls in the consumer's backend, not presigned URLs. All part URLs are presigned up front (10000 parts maximum, minimum part size 5 MiB except the last). Content type and content disposition are set server-side by `CreateMultipartUpload`.
- **Content safety by default.**
  - `Content-Disposition` is `inline` only for content types in `inlineContentTypes` (default: JPEG, PNG, WebP, GIF, AVIF, PDF, MP4, WebM, MP3, plain audio and video types). Everything else, including `text/html` and `image/svg+xml`, is stored as `attachment`, so uploaded HTML or SVG never renders on the distribution domain.
  - Filename in the header uses `filename="ascii-fallback"; filename*=UTF-8''percent-encoded` (RFC 6266). Control characters, quotes, path separators removed, length capped at 255.
  - `nosniff` response header on non-image behaviors.
  - `allowedContentTypes` restricts what can be uploaded at all.
  - Content type is normalized (lowercase, parameters stripped) and validated against `^[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+$`.
  - The optimizer already sniffs the real image format from the bytes, so a mislabelled file is not processed as the declared type.
- **Presigner:** `@aws-sdk/s3-request-presigner` with an injected `S3Client`, so the SDK works from Node.js and Bun backends with the consumer's credentials. `Content-Type`, `Content-Disposition` and optional `Content-Length` are signed headers and are returned in `uploadRequest.headers`, the uploader must send exactly these.
- **Presigned URL expiry covers the whole transfer** (verified in Task 2: an upload still running at expiry is cut with 403 "Request has expired"). A single PUT URL must outlive the upload, so the default window derives from `size`. Multipart: each part must finish within its window, and parts start over a long period, so `signUploadParts` issues fresh URLs on demand, a batch just before those parts start, instead of long-lived URLs up front.
- **Presigned URL lifetime** is also capped by the lifetime of temporary credentials. Document this.
- **Upload notifications through EventBridge.** The event carries the object key, size and ETag but not the content type. The key contains the identifier, so a consumer Lambda matches on `identifier` by parsing the key. EventBridge rules are static, so matching a specific identifier happens in the consumer's code, not in the rule. The SDK exports `parseUploadedEvent(event)` returning `{ identifier, access, size, etag }` and returning `undefined` for keys that are not file-storage keys (wrong prefix or malformed identifier, so objects written by other means do not break the consumer). Delivery is at least once, so consumer code must be idempotent. The notification means "bytes arrived", not "bytes are safe" (no content verification in this package). Multipart parts and aborted uploads produce no event, only the completed object does.
- **Browser helper in its own export** so a frontend bundle never imports the AWS SDK.

### Out of scope

- HTTP upload endpoint and its authentication modes.
- Virus scanning and deleting orphaned or unused uploads (the EventBridge notification can drive both from consumer code).
- A per-file EventBridge rule (rules are static, matching a file happens in consumer code).
- Server-side verification that uploaded bytes match the declared content type (only the optimizer sniffs).
- Resumable multipart after a browser refresh (the consumer can persist `uploadId` and call a future list-parts API).
- ADR-005 remote sources and HMAC signing of the optimizer.

## Execution Instructions

This plan is executed by a main session that spawns one subagent per task.
After each task, the user reviews changes and signals "continue" to proceed.

**Check gates** (run after every task):

1. `bun run check` (oxfmt + oxlint)
2. `bun run type-check` (tsc per workspace package)
3. `bun test` (tests across all packages)

**Rules for subagents:**

- Each task must be self-contained
- No commits - leave changes uncommitted for review
- Start with `git pull --rebase origin main` before making any changes (once, at the beginning of the plan)
- Follow the project's code style (see `.kiro/steering/`)
- If check gates fail on unrelated existing issues, note them but don't fix
- Use `workspace:^` for intra-monorepo dependencies
- Use `catalog:` for shared external dependencies
- Run `bun install` after adding dependencies
- Run `bun run recalculate-dependencies` after changing intra-monorepo deps
- Deployed spikes and samples need the user's approval before `cdk deploy`, use the same rules as `.kiro/plans/image-optimizer.md` Task 1 (throwaway stack, destroyed afterwards)

**Operational notes:**

- Build tool is bunup - `bun run build` builds all packages
- Barrel exports (`index.ts`) are used for package public APIs
- ADRs live in `packages/<name>/docs/` - create one for significant decisions
- Package names differ from directory names - always read `package.json` before creating changesets
- The package is new, so it starts at `0.0.0` and needs the pre-1.0 README banner (see `.kiro/steering/versioning.md`)
- No narrating comments, JSDoc only on exported API (see `.kiro/steering/typescript.md`)

## Tasks

### Task 1: Scaffold the package and write the motivation ADR

- [x] Follow `.kiro/skills/add-package/SKILL.md`: `bun run add-package file-storage` creates `packages/file-storage/`.
- [x] `package.json`: name `@beesolve/file-storage`, exports `"."`, `"./client"`, `"./cdk"`, `"./package.json"` (same shape as `packages/image-optimizer/package.json`), `files` with `dist`, `docs/how-to`, `DOCS.md`. Peer dependencies: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/cloudfront-signer`, `aws-cdk-lib`, `constructs`. Dependency: `@beesolve/image-optimizer` as `workspace:^`.
- [x] Add the three AWS SDK packages to the workspace catalog if missing. Update `bunup.config.ts` entries for the three exports. Run `bun install` and `bun run recalculate-dependencies`.
- [x] `docs/adr-001-motivation.md` in the ADR format from `.kiro/steering/adrs.md`: why a standalone package (SDK, browser helper and construct must agree on identifier format, prefixes, headers and the CloudFront key group), why it is separate from `image-optimizer` (storage and access control versus transformation, optimizer stays usable with a bucket the consumer fills itself), boundaries (no HTTP endpoint, no upload completion events, no remote sources).
- [x] `README.md` stub with the pre-1.0 stability banner. Add the mapping `packages/file-storage/` -> `@beesolve/file-storage` to the "Known mappings" list in the steering file that contains it (`grep -rn "Known mappings" .kiro/steering`).

**Files:** `packages/file-storage/{package.json,tsconfig.json,index.ts,README.md,docs/adr-001-motivation.md}`, `bunup.config.ts`, `dependencies.json`, root `package.json` catalog, steering file with the mappings.

**Acceptance criteria:** `bun install`, `bun run type-check` and `bun run check` pass with the empty package.

---

### Task 2: Deployed spikes (needs approval before deploying)

Goal: answer the open questions before building on them. Throwaway stack under `packages/samples/fileStorageSpike/` (deleted at the end), results recorded in this plan under "Findings From Task 2 Spikes" and in the ADRs written in Task 4 and Task 6.

- [x] **Signed URLs with the optimizer's viewer-request function.** Deploy a distribution with one `ImageOptimizer` behavior (use the current single-prefix construct) and add a `trustedKeyGroups` key group to that behavior by escape hatch (`addPropertyOverride` on the `CfnDistribution` behavior). Sign with `getSignedUrl` from `@aws-sdk/cloudfront-signer` using a custom policy. Record: (a) does a request with a valid signature and `?w=400` succeed, or does the edge function (which drops unknown query parameters) break validation. (b) Is a request without a signature rejected with 403 before the Lambda runs (check the Lambda invocation count). (c) Does a second signature (different expiry) hit the same cache entry (`X-Cache: Hit from cloudfront`). (d) Wildcard policy (`/private/{id}*`) versus exact URL policy: which requests match. (e) Expired signature returns 403. (f) Same checks for a non-image file under the same prefix (S3 origin behavior). (g) If (a) fails, repeat with signed cookies, and with an edge function variant that keeps the signature parameters.
- [x] **Presigned PUT.** From a Node.js 24 script and from Bun, create a presigned PUT with `Content-Type`, `Content-Disposition` and `Content-Length` using `@aws-sdk/s3-request-presigner`. Record which headers end up in `SignedHeaders`, which must be returned to the uploader, what happens if the uploader sends a different `Content-Type` or length, and that browser PUT works with the bucket CORS config (use a small page opened with `Bun.WebView` or a manual check).
- [x] **Multipart.** Create a multipart upload, presign part URLs, upload 3 parts from a browser page, complete from Node.js. Record: `ETag` readable in the browser only with `ExposeHeaders: ETag`, content type and disposition set on the final object, behavior of `abortIncompleteMultipartUploadAfter`.
- [x] **Expiry semantics.** Verify that a presigned PUT whose request started before expiry completes after the expiry time (upload slower than `expiresInSeconds`), and that a request started after expiry is rejected with 403. Same for `UploadPart`. This is what the multipart defaults rely on.
- [x] **Credentials lifetime.** Presign with Lambda role credentials and with `expiresInSeconds: 3600` and measure the effective expiry (credentials expire earlier). Record the result for the docs.
- [x] **Key pair generation.** Prototype the custom resource that generates an RSA 2048 key pair, creates a `PublicKey`, and stores the private key in Secrets Manager. Record the deploy behavior on update and delete (key must not rotate on every deploy, secret is removed with the stack).
- [x] Destroy the spike stack and remove it from the repository.

**Files:** `.kiro/plans/file-storage.md` (findings section), throwaway `packages/samples/fileStorageSpike/` (removed at the end).

**Result:** Done 2026-11-28, see "Findings From Task 2 Spikes". No stop condition was hit.

**Acceptance criteria:** Findings recorded for each bullet. If the signature does not survive the edge function and no fallback works, stop and ask the user before Task 3.

---

### Task 3: Multiple prefixes with viewer restriction in `ImageOptimizer`

Extends `packages/image-optimizer` (unpublished, `0.0.0`). The exact edge-function change depends on the Task 2 result.

- [x] Read `packages/image-optimizer/cdk.ts`, `src/config.ts`, `src/environment.ts`, `src/fetchHandler.ts` (`pathToKey`), `src/edge.ts` first.
- [x] New prop `prefixes?: ReadonlyArray<ImageOptimizerPrefix>` where `ImageOptimizerPrefix = { pathPrefix: string; trustedKeyGroups?: ReadonlyArray<IKeyGroup>; responseHeadersPolicy?: IResponseHeadersPolicy }`. `assetsPathPrefix` stays as the shorthand for a single unrestricted prefix. Passing both throws. Passing neither means `[{ pathPrefix: "assets" }]`. Reject duplicate and overlapping prefixes (one prefix being a path prefix of another) with a descriptive error.
- [x] For each prefix: image behaviors (`/{prefix}/*.{ext}`) and the S3 behavior (`/{prefix}/*`) get `trustedKeyGroups` and `responseHeadersPolicy` when given.
- [x] Environment variable `ASSETS_PREFIX` becomes `ASSETS_PREFIXES` (comma separated). `config.ts` parses it with Valibot, `pathToKey` matches the request path against the configured prefixes (longest first) and returns 404 for paths outside all of them.
- [x] No change to `src/edge.ts` (Task 2: CloudFront validates the signature before the viewer-request function, which drops the signature parameters). Add an `edge.test.ts` case that `Policy`, `Signature`, `Key-Pair-Id` and `Expires` are dropped from the canonical query.
- [x] Lambda image responses already carry `X-Content-Type-Options: nosniff` (verified in Task 2), keep a handler test for it.
- [x] ADR `packages/image-optimizer/docs/adr-009-multiple-prefixes-and-viewer-restriction.md`.
- [x] Update `packages/image-optimizer/README.md` and `docs/how-to/getting-started.md` for the new props. `generateUrl` keeps taking `assetsPathPrefix` (it is just a path segment).
- [x] Tests: `tests/cdk.test.ts` (two prefixes produce the expected behaviors and `TrustedKeyGroups` only on the restricted one, overlap rejected, both props rejected, env var value), `tests/config.test.ts`, `tests/fetchHandler.test.ts` (`pathToKey` with several prefixes and outside all prefixes), `tests/edge.test.ts` if the edge function changed, `tests/handler.test.ts` for the `nosniff` header. Update the existing sample `packages/samples/imageOptimizer` if it breaks.
- [x] Changeset for `@beesolve/image-optimizer` (read `package.json` name and version first).

**Files:** `packages/image-optimizer/{cdk.ts,src/config.ts,src/environment.ts,src/fetchHandler.ts,src/edge.ts,src/responses.ts,README.md,docs/*}`, `packages/image-optimizer/tests/*`, `.changeset/*.md`.

**Acceptance criteria:** `bun test packages/image-optimizer` passes, existing sample stack still synthesizes (`bun run type-check` in `packages/samples`).

---

### Task 4: SDK core, identifiers, headers, single upload

- [x] `packages/file-storage/src/contentTypes.ts`: content type normalization and validation, `defaultInlineContentTypes`, extension table (`extensionForContentType`), allow-list matching (`type/*` patterns), `allowedContentTypes` check that throws `Error("Content type not allowed: ...")`.
- [x] `src/filename.ts`: sanitize filename (control characters, quotes, `/`, `\`, length 255, empty becomes `file`), `contentDisposition({ filename, inline })` producing `inline|attachment; filename="..."; filename*=UTF-8''...`, extension fallback from filename.
- [x] `src/identifier.ts`: `createIdentifier({ contentType, filename })` (uses `crypto.randomBytes(32)`), `parseIdentifier(identifier)` validating `^[A-Za-z0-9_-]{43}\.[a-z0-9]{1,10}$` (throws on anything else, this guards every SDK function against path traversal), `objectKey({ identifier, access, prefixes })`.
- [x] `src/storage.ts`: `createFileStorage(props)` returning the object from the Public API Surface. In this task implement `createUpload`: validate input with Valibot (`access` via `v.picklist(accessLevels)`, `expiresInSeconds` integer 1..604800 default 60, `size` positive integer optional), build `PutObjectCommand` with `Bucket`, `Key`, `ContentType`, `ContentDisposition`, optional `ContentLength`, presign with `getSignedUrl(s3, command, { expiresIn, signableHeaders / unhoistableHeaders as determined by the Task 2 spike })`, return `{ identifier, uploadRequest: { url, httpMethod: "PUT", headers } }` where `headers` contains exactly the signed headers the uploader must send. The other methods are added in later tasks (declare them on the returned object only when implemented, do not leave stubs).
- [x] `src/uploadedEvent.ts`: `parseUploadedEvent({ event, prefixes })` for the EventBridge `Object Created` event (`detail.object.key`, `detail.object.size`, `detail.object.etag`, `detail.bucket.name`). Validate the event shape with Valibot, decode the URL-encoded key, strip the prefix, run `parseIdentifier`. A standalone function (not part of `createFileStorage`) because it runs in the consumer's Lambda without S3 or CloudFront settings. Types `UploadedEvent` and `UploadedFile`.
- [x] `index.ts` barrel: `createFileStorage`, `parseUploadedEvent`, types, `accessLevels`.
- [x] `docs/adr-002-identifiers-and-key-layout.md` (extension in the identifier, content type wins over filename, 32 random bytes, access not encoded) and `docs/adr-003-content-safety.md` (inline allow list, attachment default, nosniff, RFC 6266, allowed types, what is deliberately not done).
- [x] Tests for `parseUploadedEvent` (`tests/uploadedEvent.test.ts`): valid public and private events, key outside both prefixes returns `undefined`, malformed identifier returns `undefined`, URL-encoded keys are decoded, a non-`Object Created` or malformed event throws a Valibot error, multipart completion event shape.
- [x] Tests (use a fake `S3Client` with a real presigner and static credentials so the URL is really signed): identifier format and uniqueness, `parseIdentifier` rejects `../x`, wrong length, uppercase extension; key layout for both access levels; default access public and default expiry 60 (`X-Amz-Expires=60` in the URL); `Content-Disposition` for `text/html` and `image/svg+xml` is `attachment`, for `image/png` is `inline`; filename with quotes, newlines, unicode, path separators; `allowedContentTypes` rejects; `size` adds a signed `content-length`; invalid `expiresInSeconds` throws.

**Files:** `packages/file-storage/src/{contentTypes,filename,identifier,storage}.ts`, `packages/file-storage/index.ts`, `packages/file-storage/tests/{contentTypes,filename,identifier,storage}.test.ts`, two ADRs.

**Acceptance criteria:** `bun test packages/file-storage` passes.

---

### Task 5: SDK multipart upload

- [x] `src/multipart.ts` and wire into `createFileStorage`: `createMultipartUpload` (validates like `createUpload`, `size` required, computes `partSizeBytes = max(requested ?? 8 MiB, 5 MiB, ceil(size / 10000))`, sends `CreateMultipartUploadCommand` with `ContentType` and `ContentDisposition`, then presigns one `UploadPartCommand` per part, returns `parts` with `start` and `end`), `completeMultipartUpload` (`CompleteMultipartUploadCommand`, parts sorted by `partNumber`, validates part numbers are unique and positive, validates `identifier` with `parseIdentifier`), `abortMultipartUpload`.
- [x] Default part URL expiry 60 seconds (same as single PUT), maximum 604800. The expiry limits when a request may START, an upload that started in time is not cut off when the URL expires (verified in Task 2). A browser starts parts in waves, so a large file starts its last part long after the first. `createMultipartUpload` therefore returns `partSizeBytes`, `partCount` and URLs only for the first `initialParts` parts (default 10, at most `partCount`), and `signUploadParts` (props in `SignUploadPartsProps`) returns URLs and ranges for any subset of parts. It is stateless, ranges are recomputed from `size` and `partSizeBytes`. Validate `partNumbers` (positive integers, at most `partCount`, unique), `size` and `partSizeBytes` (same rules as at creation).
- [x] Tests: part count and ranges for sizes 1 byte, exactly one part, 5 MiB + 1, 100 GiB (part size raised so the count is at most 10000, last part shorter), size 0 rejected, complete and abort send the right commands (inspect with `aws-sdk-client-mock` or a recording fake client, whichever the repo already uses, otherwise a plain fake with `send`), unsorted parts get sorted, duplicate part numbers rejected, `signUploadParts` returns the same ranges as creation for a subset and rejects invalid part numbers.
- [x] `docs/adr-004-single-and-multipart-upload.md`: why presigned PUT plus multipart with server-side completion, why no presigned POST (no `size` requirement, response shape `{ url, httpMethod, headers }`), why completion is not presigned, limits (5 GiB single PUT, 10000 parts, 5 MiB minimum part), expiry applies to the start of a request (Task 2 result), why short windows plus `signUploadParts` instead of long-lived part URLs, credentials lifetime from the Task 2 spike.

**Files:** `packages/file-storage/src/multipart.ts`, `packages/file-storage/src/storage.ts`, `packages/file-storage/tests/multipart.test.ts`, ADR.

**Acceptance criteria:** `bun test packages/file-storage` passes.

---

### Task 6: SDK URLs for public, private and download

- [x] `publicUrl({ identifier, mutations })`: `generateUrl` from `@beesolve/image-optimizer` with `baseUrl`, `assetsPathPrefix` = public prefix, `path` = identifier, mutations. Mutations on a non-image identifier (extension not `jpg`, `jpeg`, `png`, `webp`) throw, because the S3 behavior would ignore them silently.
- [x] `signPrivateUrl({ identifier, mutations, expiresInSeconds, allowAnyMutation })`: requires `cloudFront` settings (throw a descriptive error when missing). Builds the unsigned URL as in `publicUrl` with the private prefix, signs with `getSignedUrl` from `@aws-sdk/cloudfront-signer` using a custom policy: `Resource` is the exact URL (default) or `{baseUrl}/{privatePrefix}/{identifier}*` when `allowAnyMutation` is true, `DateLessThan` from `expiresInSeconds` (default 3600, 1..604800). Apply any change that Task 2 found necessary (for example signed cookies or parameter handling).
- [x] `signDownloadUrl({ identifier, access, filename, expiresInSeconds })`: S3 presigned GET with `ResponseContentDisposition: attachment; filename=...` (reuse `contentDisposition`), default expiry 60.
- [x] `docs/adr-005-private-access-with-cloudfront-signed-urls.md`: trusted key group versus HMAC from ADR-005 of the optimizer (different threat, native expiry, no edge code, edge only holds the public key), exact versus wildcard policy, shared cache across signatures, what a leaked URL allows, key rotation with several keys in the group, why download can bypass CloudFront.
- [x] Tests: generate an RSA key pair in the test, sign, and verify the URL carries `Policy`, `Signature`, `Key-Pair-Id`, decode `Policy` and assert resource, expiry and the wildcard variant; mutations land in the signed resource; non-image identifier with mutations throws; missing `cloudFront` throws; `signDownloadUrl` contains `response-content-disposition`.

**Files:** `packages/file-storage/src/urls.ts`, `packages/file-storage/src/storage.ts`, `packages/file-storage/tests/urls.test.ts`, ADR.

**Acceptance criteria:** `bun test packages/file-storage` passes.

---

### Task 7: Browser upload helper

- [x] `packages/file-storage/client.ts` (entry of the `./client` export, check how `packages/image-optimizer` names its secondary entries and mirror it in `bunup.config.ts`): `uploadFile` and `uploadFileMultipart` from the Public API Surface. No imports from `@aws-sdk/*` or Node modules.
- [x] Shared wire types (`UploadRequest`, `MultipartPart`, `CreateMultipartUploadResult`) live in `src/types.ts` with no AWS or Node imports, so `client.ts` imports them without pulling in the SDK entry.
- [x] `uploadFile`: `XMLHttpRequest` when `onProgress` is given (fetch has no upload progress), `fetch` otherwise. Sends exactly `uploadRequest.headers`. Non-2xx throws `Error` with status and S3 error body. Honors `AbortSignal`.
- [x] `uploadFileMultipart`: takes `{ file, upload, signParts, concurrency, onProgress, signal }` where `upload` is the `CreateMultipartUploadResult` and `signParts(partNumbers)` is a callback that returns fresh `MultipartPart`s (the consumer implements it with a backend call to `signUploadParts`). Slices the blob by `start` and `end`, keeps the URLs from `upload.parts` for the first parts, and before starting further parts requests URLs in batches of `concurrency * 2` through `signParts`, so every URL is used within seconds of being issued. Aggregates progress, reads the `ETag` response header (throws a descriptive error when it is not readable, pointing at the CORS `ExposeHeaders` setting), retries a failed part up to 3 times (a retry asks `signParts` for a new URL), aborts all on `AbortSignal`.
- [x] Tests (`tests/client.test.ts`, run with `bun test`, stub `fetch` and a minimal `XMLHttpRequest`): headers sent, progress aggregation, retry then success, failure after 3 attempts, abort, missing ETag error, parts ordering in the result.

**Files:** `packages/file-storage/client.ts`, `packages/file-storage/src/client/*.ts`, `packages/file-storage/tests/client.test.ts`, `bunup.config.ts`.

**Acceptance criteria:** `bun test packages/file-storage` passes, a bundle of `client.ts` contains no `@aws-sdk` import (assert in a test by building with `Bun.build` and scanning the output).

---

### Task 8: CDK construct

- [x] `packages/file-storage/cdk.ts` with `FileStorage` and `FileStorageProps`: `distribution` (required, `createImageOptimizerDistribution` result), `allowedOrigins` (required, `ReadonlyArray<string>`), `publicPrefix` (default `public`), `privatePrefix` (default `private`), `publicKeys?: ReadonlyArray<PublicKey>` (when absent the key pair is generated), `optimizer?: Omit<ImageOptimizerProps, "bucket" | "distribution" | "prefixes" | "assetsPathPrefix">`, `removalPolicy` (default `RETAIN`, `autoDeleteObjects` only when `DESTROY` is passed, since this bucket holds user data).
- [x] Bucket, CORS, lifecycle, key group, optional generated key pair custom resource (design from the Task 2 spike; the custom resource handler is a small Node.js Lambda bundled like other custom resources in the repo, check `packages/cdk-constructs` for an existing pattern first), `ResponseHeadersPolicy` with `nosniff`, `ImageOptimizer` with the two prefixes from Task 3, wired so only `private` has `trustedKeyGroups`.
- [x] `eventBridgeEnabled: true` on the bucket and `onUploaded(id: string, props: OnUploadedProps)` with `target: IRuleTarget` and `access?: Access` (default both prefixes). Pattern: `source: ["aws.s3"]`, `detailType: ["Object Created"]`, `detail.bucket.name: [bucket.bucketName]`, `detail.object.key: [{ prefix: "public/" }]` (and/or `private/`). Returns the `Rule`. The optimizer's intermediate bucket is a separate bucket, so its writes produce no events here (assert in a test).
- [x] Expose `bucket`, `optimizer`, `keyGroup`, `privateKeySecret`, and `keyPairId` (the id of the first public key, needed by the SDK `cloudFront.keyPairId`).
- [x] `docs/adr-006-construct-layout.md`: one bucket for both access levels, one optimizer, generated key pair versus bring-your-own, retained bucket by default, no HTTP endpoint.
- [x] Tests with `Template.fromStack` (`tests/cdk.test.ts`): bucket blocks public access and has the multipart lifecycle rule and CORS with `ETag` exposed; key group exists and is referenced as `TrustedKeyGroups` only on private behaviors; the public behaviors have none; bring-your-own keys create no custom resource and no secret; the generated variant creates a secret; default removal policy is `Retain`; the bucket has EventBridge notifications enabled; `onUploaded` creates a rule with the expected pattern for `public`, `private` and both, and attaches the given target; `allowedOrigins` empty throws.

**Files:** `packages/file-storage/cdk.ts`, `packages/file-storage/src/keyPair/*` (custom resource handler), `packages/file-storage/tests/cdk.test.ts`, ADR.

**Acceptance criteria:** `bun test packages/file-storage` passes, `bun run build` emits `dist/cdk.js` and the custom resource bundle.

---

### Task 9: Sample with frontend uploader (needs approval before deploying)

- [x] `packages/samples/fileStorage/`: `stack.ts`, `app.ts` entry (mirror `packages/samples/imageOptimizer/app.ts`), `api/handler.ts`, `site/`, `README.md`. Add `deploy:fileStorage`, `integ:fileStorage:deploy`, `integ:fileStorage:destroy`, `verify:fileStorage` scripts to `packages/samples/package.json`, register the stack in `packages/samples/app.ts`.
- [x] Stack, authenticated with our own auth package (model it on `packages/samples/authSpaWithApi/stack.ts`, read it first): `AuthGateway` from `@beesolve/auth-service/cdk` (`stage: "dev"`, `frontendUri`, `allowSignUp: true`, `authorizerCache: "disabled"`, dev code `000000`, no email delivery), a `StaticWebsite` for the page, and that site's `distribution` passed as `distribution` to `FileStorage` so site, `/api/*`, `/auth/*`, `/public/*` and `/private/*` share one origin. The API Lambda (`Nodejs24Function`) is attached with `auth.addAuthorizedEndpoint({ lambda, path: "/api/{proxy+}" })` and a `/api/*` behavior with `auth.ensureCookieFunction`, exactly as in the auth sample. `allowedOrigins` and `frontendUri` come from a `SAMPLES_FILE_STORAGE_FRONTEND_URI` env var in `mise.toml` (the bucket CORS cannot reference the distribution domain without a circular dependency), follow the first-deployment procedure in `.kiro/steering/sveltekit-lambda.md`. The site `contentSecurityPolicy.connectSrc` must allow `'self'` and the regional S3 endpoint of the bucket for the direct PUT. The README states why the API sits behind the auth gateway: the SDK is meant to be called only from authenticated backends, an open upload API lets anyone store files in the bucket.
- [x] Ownership table (DynamoDB, `pk = identifier`, marshall options as in `.kiro/steering/typescript.md`): `POST /api/uploads` writes `{ identifier, userId, access, filename, contentType, status: "pending" }` with `ConditionExpression: "attribute_not_exists(pk)"` and `userId` from `getAwsLambdaAuthorizerContext`. Every read route (`/api/files/*`) loads the item and answers 404 when `userId` differs, so one user cannot sign URLs for another user's private files. This is what "the consumer persists identifier and access" looks like. The same Lambda is used for single and multipart uploads and for `POST /api/uploads/{identifier}/parts` (`signUploadParts`, owner-checked).
- [x] Upload notification: a Node.js 24 Lambda subscribed with `storage.onUploaded`, which calls `parseUploadedEvent` and updates the table item to `status: "uploaded"` with `ConditionExpression: "attribute_exists(pk) AND #status = :pending"` (idempotent for repeated events, ignores unknown identifiers). `GET /api/files/{identifier}/status` returns the status and the frontend shows "uploaded and confirmed" after the browser upload finished.
- [x] API routes (all behind the authorizer): `POST /api/uploads` (calls `createUpload` or `createMultipartUpload` depending on the file size, a size threshold of 16 MiB), `POST /api/uploads/{identifier}/parts`, `POST /api/uploads/{identifier}/complete` (`completeMultipartUpload`), `GET /api/files` (list own files), `GET /api/files/{identifier}?w=...` (returns `publicUrl` or `signPrivateUrl` depending on the stored access), `GET /api/files/{identifier}/download` (`signDownloadUrl`), `GET /api/files/{identifier}/status`. The Lambda loads the private key from `privateKeySecret` once per cold start.
- [x] Frontend: static page with a minimal sign-in (email and dev code, follow `packages/samples/authSpaWithApi/site` for the auth client usage) (Vite, vanilla TypeScript, `@drop-in/graffiti` for the UI as required by `.kiro/steering/sveltekit-lambda.md`; hand-roll only what graffiti lacks, such as a progress bar). Choose file, choose public or private, upload with `uploadFile` or `uploadFileMultipart` (with `signParts` calling `/api/uploads/{identifier}/parts`) from `@beesolve/file-storage/client` showing progress, then show a gallery: images rendered through the optimizer with a thumbnail and a larger variant, non-images as download links, private files with signed URLs that expire (show the remaining time).
- [x] `verify.ts` (like `packages/samples/imageOptimizer/verify.ts`): sign in through the auth service with the dev code and keep the session cookie, an API call without a cookie is rejected, upload a public image, a private image, a PDF and an HTML file through the API, a second user gets 404 for the first user's private file; assert public image mutation returns WebP with `?w=200`, private URL without signature returns 403, private signed URL works and a tampered or expired one returns 403, the PDF is served inline, the HTML file is served with `Content-Disposition: attachment` and `nosniff`, an upload with a wrong `Content-Type` header is rejected by S3, a multipart upload of a 20 MiB file completes and downloads with the same size (use a part size of 5 MiB and `initialParts: 1` so most parts need `signUploadParts`), and `/status` becomes confirmed for both a single and a multipart upload (poll with a timeout) and stays unconfirmed for an identifier whose upload was never performed.
- [x] Optionally a screenshot script like `screenshots.ts` of the image optimizer sample (only if cheap, skip otherwise).

**Files:** `packages/samples/fileStorage/**`, `packages/samples/package.json`, `packages/samples/app.ts`, `packages/samples/mise.toml.example`.

**Acceptance criteria:** `bun run type-check` in `packages/samples` passes. After the user approves a deploy, `bun run verify:fileStorage` passes against the deployed stack and the stack is destroyed.

**Result:** Done 2026-12-01, see the Status block. The optional screenshot script was skipped.

---

### Task 10: Documentation

- [x] `packages/file-storage/README.md`: banner, install, quick start (construct, SDK in a backend, browser helper), a table of construct props, SDK functions, security defaults (inline allow list, attachment default, nosniff, exact-URL signatures, credential lifetime), how it combines with the optimizer (`mutations`), limits (5 GiB single PUT, 10000 parts).
- [x] `DOCS.md` index with keywords (names of every exported function and prop type), `docs/how-to/getting-started.md` (deploy construct, load the private key, create an upload, upload from the browser), `docs/how-to/private-files.md` (sign, expiry, wildcard policy, key rotation, download), `docs/how-to/large-files.md` (multipart flow with the backend completion call), `docs/how-to/upload-notifications.md` (`onUploaded`, `parseUploadedEvent`, idempotency, at-least-once delivery, what the event does not contain). Use the `sync-package-docs` skill (`.kiro/skills/sync-package-docs/SKILL.md`) to keep them aligned.
- [x] Update `packages/image-optimizer/README.md` with a pointer: "Pair with `@beesolve/file-storage` for user uploads".
- [x] Changeset for `@beesolve/file-storage` (new package, `0.0.0`, patch or minor per `.kiro/steering/versioning.md`).

**Files:** `packages/file-storage/{README.md,DOCS.md,docs/how-to/*}`, `packages/image-optimizer/README.md`, `.changeset/*.md`.

**Acceptance criteria:** `bun run check`, `bun run type-check`, `bun test` pass. Every exported symbol of `index.ts`, `client.ts` and `cdk.ts` appears in `DOCS.md` keywords.

---

### Task 11: Reserve the package name and finish

- [x] Follow `.kiro/skills/publish-placeholder-package/SKILL.md` to publish the `0.0.0` placeholder and configure the npm Trusted Publisher. This needs the user's npm access, so stop and hand the exact steps to the user instead of running them.
- [x] Final full run: `bun run build`, `bun run check`, `bun run type-check`, `bun test`.
- [x] Update the `Status` line of this plan to reflect the completed tasks.

**Files:** `.kiro/plans/file-storage.md`.

**Acceptance criteria:** All check gates pass, the user confirmed the placeholder is published.

---

## Findings From Task 2 Spikes

Run on 2026-11-28 in `shared-dev` (eu-central-1, throwaway stack `FileStorageSpike`, destroyed, spike code removed). SDK versions: `@aws-sdk/s3-request-presigner` 3.1179.0, `@aws-sdk/cloudfront-signer` 3.1177.0, Bun 1.4.5 and Node 26 for the scripts.

**Signed URLs with the optimizer (decision: trusted key group works, no change to `edge.ts`)**

- CloudFront validates the signature before the viewer-request function runs. `?w=400&Expires=..&Key-Pair-Id=..&Signature=..` returned 200 `image/webp` with `X-Image-Optimizer: optimized`. The edge function drops the signature parameters, so they never reach the cache key or the Lambda.
- One cache entry serves every valid signature: a second signature with a different expiry was `Hit from cloudfront` (also for the S3 behavior, a PDF).
- Unsigned requests return 403 `MissingKey` from CloudFront, for images and for non-images. Lambda invocations after two unsigned requests: 0.
- Exact policy: the signature covers the URL including the query string. A URL signed without `?w=` and extended with `&w=200` returns 403. Different `w` needs a new signature.
- Wildcard policy `{base}/private/test.jpg*` (custom policy with `Policy` parameter): `&w=200`, `&w=300&fit=max` and an extra `utm_source` all worked, and `utm_source` shared the cache entry. Signed cookies and edge variants (spike item g) were not needed.
- Expired signature, tampered signature: 403 `AccessDenied`. A signed URL for an object that does not exist returns 403 (S3 with OAC and no `s3:ListBucket`), not 404, for non-images. Images that do not exist return 404 from the Lambda with `no-store`.
- The Lambda response carries `X-Content-Type-Options: nosniff` and `Cache-Control: public, max-age=31536000`. S3-served files (PDF) have neither: the response headers policy with `nosniff` in Task 8 is needed.
- Property override on the behaviors works: `DistributionConfig.CacheBehaviors.{0..8}.TrustedKeyGroups` (8 image behaviors plus the S3 behavior). Task 3 should use the proper behavior option (`trustedKeyGroups` in `addBehavior`) instead.

**Presigned PUT (changes the plan)**

- The presigner does NOT sign `Content-Type` by default. With default options `SignedHeaders=content-disposition;content-length;host` and an upload with any content type, or none, succeeded (stored as `binary/octet-stream`). Pass `signableHeaders: new Set(["content-type"])` and `SignedHeaders` becomes `content-disposition;content-length;content-type;host`. Then a different or missing `Content-Type`, a missing `Content-Disposition` and a different length are all 403 `SignatureDoesNotMatch`. `unhoistableHeaders` made no difference here.
- Headers the uploader must send: exactly `Content-Type` and `Content-Disposition` (and `Content-Length`, which the browser sets from the body, so a wrong size fails automatically). `ContentLength` in the command is what makes the signature size-bound.
- Bun and Node behave the same.
- Bucket CORS: preflight 200 with `allow-headers: content-type, content-disposition` and `allow-methods: PUT, GET, HEAD`. S3 echoes only the requested headers, so `allowedHeaders: ["*"]` is fine.

**Multipart**

- `UploadPart` presigned URLs sign only `host`, so no headers are required from the uploader. 5 MiB + 5 MiB + 1234 bytes uploaded, completed from the SDK, final object has `ContentType` and `ContentDisposition` from `CreateMultipartUpload`.
- With `ExposeHeaders: ETag` the part response carries `access-control-expose-headers: ETag` and `access-control-allow-origin`, so the browser can read the ETag. (Browser access was verified through the response headers, not in a real browser.)
- The 7 day abort rule is configured but its effect cannot be observed in a spike.

**Expiry semantics (the plan was WRONG, see the corrections below)**

An upload must FINISH before the URL expires, not just start. Slow uploads (1 chunk per second, `Content-Length` set):

| URL expiry | upload duration | result                                                      |
| ---------- | --------------- | ----------------------------------------------------------- |
| 10 s       | 3 s             | 200                                                         |
| 10 s       | 8 s             | 200                                                         |
| 10 s       | 14 s            | 403 `AccessDenied` "Request has expired", cut at about 13 s |
| 30 s       | 40 s            | 403 "Request has expired"                                   |

`UploadPart` behaves the same (10 s / 3 s: 200, 10 s / 14 s: 403). A request started after the expiry is 403.

**Credentials lifetime**

- A URL presigned with temporary credentials stops working when the credentials expire, even if `X-Amz-Expires` is longer: credentials with a 900 s session, URL `X-Amz-Expires=3600`: 200 at start, 400 "The provided token has expired" after 15 minutes.
- A Lambda role presigned URL with `X-Amz-Expires=604800` worked immediately. The Lambda credentials do not expose their expiry through the SDK provider (`expiration` undefined), so the effective lifetime of Lambda-role URLs is not measured. Document: a URL is valid until the earlier of its expiry and the credentials expiry, and the SDK should be used with long-lived (IAM user) or freshly refreshed credentials if long windows are needed.

**Key pair custom resource**

- Works: a Node.js 24 Lambda (`@aws-sdk/client-cloudfront` and `client-secrets-manager` come with the runtime, no bundling) generates RSA 2048, creates the `PublicKey`, writes the private key to a Secrets Manager secret created by CDK. `KeyGroup` with `PublicKey.fromPublicKeyId(..., resource.getAttString("PublicKeyId"))` works.
- Update does not rotate: changing a property triggered an Update that kept the same public key id (11 s deploy). The Update handler is a no-op returning the existing physical id.
- Destroy removes the key group, the public key (the handler calls `GetPublicKey` then `DeletePublicKey` with `IfMatch`) and the secret. Nothing was left in the account except the Lambda log groups (deleted by hand), so the construct should own log groups for the custom resource functions as in `ownAutoDeleteObjectsLogGroup`.
- Quotas in the account: 10 public keys, 10 key groups, 5 keys per group, 4 key groups per distribution.

**EventBridge notifications (feeds Task 4 and Task 8)**

- `eventBridgeEnabled: true` plus a rule on `aws.s3` / `Object Created` delivers one event per object. Single PUT: `detail.reason = "PutObject"`. Multipart: exactly one event with `reason = "CompleteMultipartUpload"`, `etag` ends with `-{partCount}`, `size` is the full size. No events for parts.
- `detail.object` has `key`, `size`, `etag`, `sequencer`. `detail` has `bucket`, `object`, `reason`, `request-id`, `requester`, `source-ip-address`, `version`, `event-version`. There is no content type, as planned.

### Corrections to the plan above that follow from the findings

- Expiry is about the whole transfer, not the start. Replace the Key Design Decision "Presigned URL expiry is about the start of a request" and the multipart paragraph: a single PUT URL must live at least as long as the upload takes, so the default cannot be 60 s for large files. Decision: `createUpload` default `expiresInSeconds` stays 60 only when `size` is known and small, otherwise derive it from `size` (assume 1 MiB/s, minimum 60 s, capped at 604800), and document that the caller can pass a larger value. For multipart, each part (8 MiB by default) must finish in its window: default 300 s per part URL, `signUploadParts` still issues URLs shortly before parts start so a leaked URL stays short-lived, retries ask for a new URL.
- `createUpload` must pass `signableHeaders: new Set(["content-type"])` to `getSignedUrl`, otherwise content type is not enforced. Add a test that an upload with another content type is rejected (real signature check on the `SignedHeaders` value).
- The Task 3 edge-function change is not needed. The Task 3 bullet about signature parameters is struck, and the key group is attached with the `trustedKeyGroups` behavior option.
- The object-missing case for private non-images is 403 (not 404). Note in the how-to.

### Environment and account facts (discovered 2026-11-28)

- AWS profile `shared-dev` (SSO, AdministratorAccess), account `252955337360`, default region `eu-central-1`. Run `aws`/`cdk` with `--profile shared-dev` (the samples `cdk` script already does). `packages/samples/mise.toml` sets `AWS_ACCOUNT` and `AWS_REGION`.
- CDK bootstrap in `eu-central-1` is version 32 (`CDKToolkit` `UPDATE_COMPLETE`), `us-east-1` has staging assets too.
- CloudFront quotas in this account: 10 public keys per account, 10 key groups per account, 5 public keys per key group, 4 key groups per distribution, 100 distributions per key group. A failed or forgotten spike that leaves public keys behind eats the account limit, check `aws cloudfront list-public-keys` and `list-key-groups` (both were empty after the spike).
- No account-level S3 public access block is configured, so every bucket must set `BlockPublicAccess.BLOCK_ALL` itself.
- Account has other sample stacks (auth, dmarc, email verify) and leftover `ImageOptimizerSpike-*` log groups from the image optimizer spikes. Do not touch them. `SamplesImageOptimizer` was NOT deployed at the time.
- Tooling on the machine: aws-cli 2.42.5, Node 26.8.1 (the Lambda runtime target is Node 24), Bun 1.4.5, macOS (BSD `sed` needs `sed -i ''`). `jq` and `python3` are available.
- `cdk synth/deploy` for a spike app: `bunx cdk --app "bun <dir>/app.ts" --profile shared-dev -o /tmp/<out> deploy --require-approval never --outputs-file <dir>/outputs.json`. Use `-o` with a temp directory so the tracked `packages/samples/cdk.out` is not overwritten. The optimizer construct reads the prebuilt `packages/image-optimizer/dist/{cdk.js,handler/handler.js,edge/function.js}`, so run `bun run build` (or `bun run build:imageOptimizer` in samples) first when `dist` is stale.
- A distribution takes about 3 minutes to create, the whole spike stack deployed in 272 s, a property-only update of the custom resource took 11 s, destroy took a few minutes.
- A deployed spike stack was cleaned up with `cdk destroy --force`. Lambda log groups of custom resource functions remain after destroy and must be deleted by hand (`aws logs delete-log-group`), unless the stack owns them.
- Packages used by the spikes (add to the catalog in Task 1): `@aws-sdk/s3-request-presigner` 3.1179.0, `@aws-sdk/cloudfront-signer` 3.1177.0. `@aws-sdk/client-s3`, `client-secrets-manager`, `client-lambda`, `client-sts` were already in the workspace catalog. `@aws-sdk/credential-providers` is NOT resolvable from `packages/samples`. `Bun.Image` rejects `{ raw: ... }` input in the constructor (`ERR_IMAGE_UNKNOWN_FORMAT`), generate test images with `createImage` from `packages/image-optimizer/tests/fixtures.ts` (a gradient PNG, then `Bun.Image(...).jpeg()`).
- Repo state when this was written: all changes uncommitted, only `.kiro/plans/file-storage.md`, `.kiro/plans/edge-analytics.md` (not ours) and a `bun.lock` diff caused by `git pull` version bumps. `git pull --rebase origin main` was already run once for this plan. Nothing from the spike remains in the repo.

### Reference snippets proven in the spikes

Copy these into Task 4, 5, 6 and 8. They are the exact shapes that were verified.

Presigned single PUT (content type enforced, disposition and length signed):

```ts
const url = await getSignedUrl(
  s3,
  new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    ContentType: contentType,
    ContentDisposition: contentDisposition,
    ContentLength: size,
  }),
  { expiresIn, signableHeaders: new Set(["content-type"]) },
);
```

Resulting `X-Amz-SignedHeaders=content-disposition;content-length;content-type;host` (`content-length` only when `ContentLength` is passed). The uploader must send exactly `Content-Type` and `Content-Disposition` with the same values. S3 error for any mismatch: 403 `SignatureDoesNotMatch`. The presigner puts `X-Amz-Content-Sha256` into the query, ignore it.

Presigned part upload (no uploader headers needed, only `host` is signed):

```ts
await getSignedUrl(s3, new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }), { expiresIn });
```

`CreateMultipartUploadCommand({ Bucket, Key, ContentType, ContentDisposition })` sets type and disposition on the final object. Complete with `CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts: [{ PartNumber, ETag }] } })`, `ETag` as returned by S3 including the quotes.

CloudFront signed URLs (`@aws-sdk/cloudfront-signer`):

```ts
getSignedUrl({ url, keyPairId, privateKey, dateLessThan }); // exact policy, canned: adds Expires, Key-Pair-Id, Signature
getSignedUrl({
  url: `${base}/private/${identifier}`,
  keyPairId,
  privateKey,
  policy: JSON.stringify({
    Statement: [
      {
        Resource: `${base}/private/${identifier}*`,
        Condition: { DateLessThan: { "AWS:EpochTime": Math.floor(expires.getTime() / 1000) } },
      },
    ],
  }),
}); // wildcard, custom policy: adds Policy, Key-Pair-Id, Signature
```

With the exact policy the query string of `url` (for example `?w=400`) is part of what is signed, so mutations must be in `url` before signing. With the wildcard policy the caller appends any optimizer query (`&w=200`) after the signature parameters. `privateKey` is the PEM string from Secrets Manager (`BEGIN PRIVATE KEY`, PKCS8).

Trusted key group on the distribution (spike used a property override, Task 3 should use the behavior option instead): the property path was `DistributionConfig.CacheBehaviors.{index}.TrustedKeyGroups`, `[keyGroup.keyGroupId]`, for 8 image behaviors (`jpg`, `JPG`, `jpeg`, `JPEG`, `png`, `PNG`, `webp`, `WEBP`) plus the S3 behavior. The default behavior was left open (it answers 404).

Key pair custom resource (Node.js 24, `Code.fromAsset` of a directory with `index.mjs`, no bundling, `Provider` framework with `onEventHandler`, timeout 60 s):

```js
import { generateKeyPairSync } from "node:crypto";

import {
  CloudFrontClient,
  CreatePublicKeyCommand,
  DeletePublicKeyCommand,
  GetPublicKeyCommand,
} from "@aws-sdk/client-cloudfront";
import { PutSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

export async function handler(event) {
  if (event.RequestType === "Create") {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const created = await cloudFront.send(
      new CreatePublicKeyCommand({
        PublicKeyConfig: {
          CallerReference: event.RequestId,
          Name: `${prefix}-${event.RequestId.slice(0, 8)}`,
          EncodedKey: publicKey,
        },
      }),
    );
    await secrets.send(
      new PutSecretValueCommand({
        SecretId: event.ResourceProperties.SecretArn,
        SecretString: privateKey,
      }),
    );
    return {
      PhysicalResourceId: created.PublicKey.Id,
      Data: { PublicKeyId: created.PublicKey.Id },
    };
  }
  if (event.RequestType === "Update") {
    return {
      PhysicalResourceId: event.PhysicalResourceId,
      Data: { PublicKeyId: event.PhysicalResourceId },
    };
  }
  const existing = await cloudFront
    .send(new GetPublicKeyCommand({ Id: event.PhysicalResourceId }))
    .catch((error) => {
      if (error.name === "NoSuchPublicKey") return undefined;
      throw error;
    });
  if (existing != null)
    await cloudFront.send(
      new DeletePublicKeyCommand({ Id: event.PhysicalResourceId, IfMatch: existing.ETag }),
    );
  return { PhysicalResourceId: event.PhysicalResourceId };
}
```

IAM for that function: `cloudfront:CreatePublicKey`, `cloudfront:GetPublicKey`, `cloudfront:DeletePublicKey` on `*`, plus `secret.grantWrite(fn)`. The secret itself is a normal CDK `Secret` (empty, the handler writes the value) with the removal policy chosen by the construct. CDK wiring that worked: `new KeyGroup(this, "KeyGroup", { items: [PublicKey.fromPublicKeyId(this, "PublicKey", resource.getAttString("PublicKeyId"))] })`. Delete order is right without extra dependencies because the key group references the resource attribute. A production construct should also (a) own the log groups of the custom resource Lambdas, (b) decide the Update behavior when the secret or name changes (the spike kept the key on every update, rotation is a manual action by adding a second key to the group), (c) treat Delete of a public key that is still used as a failure to surface.

Bucket settings that worked: `BlockPublicAccess.BLOCK_ALL`, `enforceSSL`, CORS `{ allowedMethods: [PUT, GET, HEAD], allowedOrigins, allowedHeaders: ["*"], exposedHeaders: ["ETag"] }`, lifecycle `abortIncompleteMultipartUploadAfter: Duration.days(7)`, `eventBridgeEnabled: true`.

EventBridge rule that worked:

```ts
new Rule(this, "ObjectCreated", {
  eventPattern: {
    source: ["aws.s3"],
    detailType: ["Object Created"],
    detail: { bucket: { name: [bucket.bucketName] }, object: { key: [{ prefix: "spike/" }] } },
  },
  targets: [target],
});
```

Real event shape (multipart completion, one event, none for parts):

```json
{
  "detail-type": "Object Created",
  "source": "aws.s3",
  "detail": {
    "version": "0",
    "bucket": { "name": "..." },
    "object": {
      "key": "spike/multi-....txt",
      "size": 10486994,
      "etag": "6c9683bfb5f247046274cc58fb781d70-3",
      "sequencer": "..."
    },
    "request-id": "...",
    "requester": "...",
    "source-ip-address": "...",
    "reason": "CompleteMultipartUpload"
  }
}
```

Single PUT has `"reason": "PutObject"` and a plain MD5 `etag`. `parseUploadedEvent` should validate `detail.bucket.name`, `detail.object.key`, `size`, `etag` and ignore everything else. Keys are URL-decoded by the parser (identifiers are base64url so they have no special characters, but other objects in the bucket may).

Slow-upload harness used for the expiry test (Node `https.request`, set `content-length` to the total, write fixed chunks with a delay, read the status and `<Code>`/`<Message>` from the XML error body). The same harness is needed in Task 9 `verify.ts` if the expiry behavior is asserted there. Results are in the table above.

Credentials-lifetime test: create a role in the account that trusts the account root with `s3:PutObject` on `spike/*`, `sts:AssumeRole` with `DurationSeconds: 900`, presign `expiresIn: 3600`, upload at t=0 (200) and at t=15.5 min (400 "The provided token has expired"). The role and the script were removed.

### Open questions and unverified items (carry into later tasks)

- Real browser behavior was not tested: CORS was verified through response headers and preflight with Node/Bun `fetch`, not through `XMLHttpRequest` in Chrome. Task 9 `verify.ts` should drive a page with `Bun.WebView` (as `packages/samples/imageOptimizer/screenshots.ts` does) for at least one single and one multipart upload, and confirm the `ETag` is readable.
- Effective lifetime of presigned URLs created with Lambda role credentials (the SDK credentials object has no `expiration` in Lambda). Treat the URL as valid until the credentials rotate (hours), document it, and keep default windows short so it does not matter.
- `abortIncompleteMultipartUploadAfter` effect, not observable in a spike.
- A signed `GET` of an image whose S3 object was deleted: the Lambda returns 404 with `no-store`, but a cached image under a valid signature keeps being served until its TTL, for private files too (deleting a file does not purge CloudFront). Not tested, decide in Task 6/8 whether to document or add an invalidation helper.
- Whether `Content-Length` signing is practical for browser multipart (each part has its own length) is irrelevant because parts sign only `host`, but a malicious holder of a part URL can upload any body of any size to that part. The part size limit is therefore not enforced by S3, only the total after completion could be checked by the consumer (HeadObject). Mention in ADR-004.
- The 5 GiB single PUT limit and the 10000 parts limit come from AWS documentation, not from the spike.

### Handover checklist for the next agent

1. Read this whole plan, then `packages/image-optimizer/cdk.ts` (single prefix today, `assetsPathPrefix`) and `packages/image-optimizer/docs/adr-004-runtime-findings.md` for how the previous spike was written up.
2. Task 1 is the next task (scaffold, catalog entries for the two presigner packages listed above, ADR-001, README stub, steering mapping). Task 2 is done, do not redeploy spikes unless a finding needs re-checking. If you do, remember the quota and cleanup notes above.
3. Deployed work needs no further approval question for this plan: the user said to go ahead and do whatever is needed to find answers before implementation. Still use throwaway stacks, destroy them, and delete leftover log groups.
4. Keep all changes uncommitted for the user's review, never push, commit only when asked, never bypass commit signing.
5. After each task run `bun run check`, `bun run type-check` and `bun test`, and update the checkboxes and the `Status` line of this plan.

## Future Work (out of scope)

- **Forward `source` in `publicUrl` and `signPrivateUrl`** (open follow-up, found 2026-12-03): `readImageDimensions` was added to `createFileStorage` (ADR-007 of `@beesolve/file-storage`, reads the image header with ranged `GetObject` requests, returns the size after EXIF orientation, writes nothing). `generateUrl` of `@beesolve/image-optimizer` needs that size as `source` for a `rect` after a size mutation, but `publicUrl` and `signPrivateUrl` do not pass `source` on to `generateUrl` yet, so such chains call `generateUrl` directly. The consumer persists the size, typically in its `onUploaded` handler.

- **HTTP upload endpoint** with selectable authentication (shared secret header, IAM function URL, authorizer) for frontends without a backend. Needs WAF rate limiting guidance and a cache-disabled GET behavior (OAC forbids the `Authorization` header from callers, so IAM callers would use a separate Function URL).
- **Content verification:** sniff uploaded bytes after upload and quarantine mismatches, optional malware scanning hook.
- **Cleanup of unused uploads:** a tag or lifecycle scheme for identifiers never confirmed by the consumer.
- **Resumable multipart:** list-parts API so a browser can resume after a reload.
- **Signed cookies** for galleries with many private files (one signature for a whole prefix of one user).
- **Per-user prefixes:** `private/{userId}/{identifier}` with policies scoped per user.
- **Remote sources and HMAC signing for the optimizer** (ADR-005 of `@beesolve/image-optimizer`).
- **Svelte component** wrapping `uploadFile` with drag and drop.
