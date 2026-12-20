# ADR-004: Staged bucket deployments and StaticWebsite releases

## Status

Accepted

## Context

`BucketDeployment` with a `distribution` uploads, prunes and invalidates in one step. Because it references the distribution, CloudFormation runs it after the distribution and everything the distribution depends on.

- When the HTML comes from another resource that is updated in the same deploy (a server-rendering Lambda), that resource switches first. For the seconds or minutes until the upload finishes, new HTML references files that are not in the bucket and the origin answers 403. With a distribution change in the same deploy the window was measured at more than 2 minutes. Making the server depend on the deployment is a cycle: deployment, distribution, server.
- `prune` (default `true`) deletes the previous version's files immediately, so a page loaded before the deploy fails on its next lazy chunk.
- `prune: false` grows the bucket without limit. An S3 lifecycle rule cannot clean it: expiry counts from the upload date, so unchanged files that are still in use would expire, and `PutBucketLifecycleConfiguration` replaces rules that CloudFormation also manages.
- `StaticWebsite` has the same partial-upload window (new `index.html` with old assets, or the reverse, until the upload and invalidation finish).

## Decision

One handler Lambda per stack (`BeesolveBucketDeploymentHandler`) backs two custom resources.

### StagedBucketDeployment

1. `upload`: one `BucketDeployment` per destination prefix with `prune: false` and no distribution.
2. A manifest (key, size, MD5 of every file) is computed at synth and stored as an asset.
3. `finalize`: after the resources passed to `finalizeAfter`, it lists the managed prefixes, fails if a manifest file is missing or differs in size, or in MD5 when the bucket's ETag is the MD5 (SSE-S3 or no encryption, single-part upload). It then deletes listed objects that are in neither the current manifest nor the previous one (read from `OldResourceProperties`), and invalidates `/*`.

### StaticWebsite

1. The release id is the SHA-256 (16 hex characters) of the bound source's object key and markers as resolved in the template, so it changes exactly when `BucketDeployment` would redeploy.
2. The source is uploaded to `releases/<releaseId>/` with `prune: false` and no distribution.
3. The distribution's S3 origin path is `/releases/<releaseId>` and the distribution depends on the upload, so the switch happens after the release is complete. Each edge serves either the old or the new release, never a mix.
4. `finalize` runs after the distribution update: it invalidates `/*` and deletes every object outside the current and the previous release, including files from before releases were used.

No lifecycle rules are used.

## Consequences

- No 403 for new files during a deploy, and pages loaded before a deploy keep working until the next one.
- The bucket holds at most two versions.
- `StaticWebsite` updates the distribution on every deploy with changed content (measured 96 to 160 seconds of CloudFront propagation), and uploads the full site every time because each release has a new prefix.
- Upgrading `StaticWebsite` uploads the first release next to the old root files. The second deploy with changed content deletes the root files.
- The construct owns the whole `StaticWebsite` bucket and every prefix of a `StagedBucketDeployment`. Objects written there by anything else are deleted.
- When the previous manifest is no longer in the CDK assets bucket, `finalize` deletes nothing and logs a warning.

## Alternatives considered

- Lifecycle rules per old release: no guaranteed grace period with age-based expiry, and the construct would have to own and merge the bucket's lifecycle configuration.
- Tagging superseded files and expiring by tag: the expiry age is still counted from the upload date.
- Upload first and keep every old file: unbounded bucket growth.
