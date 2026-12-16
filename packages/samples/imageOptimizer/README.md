# imageOptimizer sample

Deploys `@beesolve/image-optimizer` with a private source bucket, the four sample photos from
`photos/` under `assets/photos/` and a few non-image files under `assets/files/`, plus
`LambdaKeepActive`.

```sh
mise exec -- bun run deploy:imageOptimizer
mise exec -- bun run verify:imageOptimizer
mise exec -- bun run destroy:imageOptimizer
```

The scripts run `imageOptimizer/app.ts`, a CDK app with only this stack, using the `shared-dev` profile. Only `AWS_ACCOUNT` and `AWS_REGION` from `mise.toml` are needed, not the `SAMPLES_*` variables of the other samples. `deploy:imageOptimizer` writes the stack outputs to `image-optimizer-outputs.json`, and `verify:imageOptimizer` reads the distribution URL from there (pass a URL to check another deployment). `bun run cdk:imageOptimizer synth` and `diff` work the same way.

The stack owns the log groups of the CDK custom resource Lambdas (`BucketDeployment` and, through `ownAutoDeleteObjectsLogGroup` from `@beesolve/cdk-constructs`, the `autoDeleteObjects` provider), so deleting it leaves no log group behind.

Stack outputs: the distribution URL, the source and intermediate bucket names and the function name.

## Integration tests

| File                    | Purpose                                                                                                                                                                                                                                                                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.ts`                | CDK app with only this stack, used by CI (`IMAGE_OPTIMIZER_STACK_NAME` sets the stack name)                                                                                                                                                                                                                                                         |
| `fixtures.ts`           | Generates the animation and transparency fixtures in `fixtures/` (`bun run fixtures:imageOptimizer`), committed so no third-party files are needed                                                                                                                                                                                                  |
| `testPages.ts`          | Generates the visual test pages with `generateUrl`, deployed to `/assets/test/`                                                                                                                                                                                                                                                                     |
| `featurePages.ts`       | Cases for `rect`, chains (`imageUrl`), `original=1`, focal point and entropy, shared by the test pages and `verify.ts` (URL and expected size in one place)                                                                                                                                                                                         |
| `verify.ts`             | Automated checks against a deployed stack (`bun run verify:imageOptimizer <url>`)                                                                                                                                                                                                                                                                   |
| `verifyLargeSources.ts` | Checks of `verify.ts` that upload a synthetic 48 MP and a 51 MP JPEG under `assets/verify/` (needs the `aws` CLI and the buckets from `image-optimizer-outputs.json`, skipped otherwise or with `IMAGE_OPTIMIZER_SKIP_UPLOADS=1`), check `rect` on them and the `maxPixels` 422, then delete the sources and their intermediates                    |
| `screenshots.ts`        | Full-page screenshots of every test page with `Bun.WebView` and Chrome (`bun run screenshots:imageOptimizer <url> <dir>`)                                                                                                                                                                                                                           |
| `timings.ts`            | Fetches a throwaway warm-up URL, then every image of the test pages once, one after another, with the browser `Accept` header and writes `timings.json` (`bun run timings:imageOptimizer <url> <dir>`). Must run before anything else requests the images                                                                                           |
| `compare.ts`            | Compares the screenshots and `timings.json` of the current run with a baseline (`bun run compare:imageOptimizer <baselineDir> <currentDir> <diffDir>`), writes diff images and the job summary, and sets `regression` and `baseline` as step outputs. `--aggregate <dir...>` prints min, p50, p95 and max of the image load times over several runs |

Test pages: `/assets/test/index.html` links `photo-01` to `photo-04` (every mutation on each photo), `animated` (animated WebP and GIF), `alpha` (PNG and WebP with transparency on a checkerboard), `rect` (pixel, fraction and `full` rectangles, clamped cases, SDK chains built with `imageUrl` from the real photo sizes), `focal` (`fp-x`, `fp-y`, `fp-z`, `coverBox` focal point, `crop=entropy` against the centre crop) and `original` (`original=1` next to the re-encoded default). `screenshots.ts` takes every page of `testPages()`, so the new pages are included. `timings.ts` reads the `<img>` `src` and `data-placeholder` attributes of the same HTML, so the URLs, including the `rect` chains built from the real photo sizes, are the ones the pages request. Every image shows its expected result and, below the link, the `Content-Type`, size and `X-Image-Optimizer` of the response.

`.github/workflows/image-optimizer-integration.yml` runs on pull requests and pushes to `main` that touch the image optimizer, `lambda-keep-active` or this sample, and on demand (`workflow_dispatch` on `main` also produces a baseline):

1. `deploy` builds the package, deploys a stack named `ImageOptimizerInteg<run id>`, fetches every image sequentially (`timings.ts`, so each first request is a cache miss, after a warm-up request), runs `verify.ts`, takes screenshots and uploads them with `timings.json` as the `image-optimizer-screenshots` artifact. It then downloads the `image-optimizer-baseline` artifact of the newest successful run on `main` that still has one, runs `compare.ts` and uploads the diff images as `image-optimizer-diffs` (only when there are some). The compare step never fails the job, it exposes `regression` as a job output and writes the comparison to the job summary.
2. `visual-review` runs only when `regression` is `true`. It uses the environment `image-optimizer-visual-review`, so with required reviewers on that environment the run waits until a reviewer compares the pages and approves. Without a flagged regression the job is skipped and no approval is asked.
3. `baseline` runs only on `main`, when `deploy` succeeded and `visual-review` was skipped or approved. It republishes the screenshots and timings as `image-optimizer-baseline` (90 days retention). A rejected review does not publish a baseline.
4. `destroy` removes the stack after the review, also when the review is skipped, rejected or an earlier step failed.

Artifacts: `image-optimizer-screenshots` (PNGs and `timings.json` of every run), `image-optimizer-diffs` (diff images of regressed pages), `image-optimizer-baseline` (published from `main` only).

The comparison first checks the PNGs byte for byte. Pages that differ are decoded and compared per pixel, so a re-encode of identical pixels is not a regression. These variables of the `compare.ts` step tune it:

| Variable                                    | Default | Meaning                                                                                        |
| ------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `IMAGE_OPTIMIZER_PIXEL_TOLERANCE`           | 2       | Largest per channel difference (0 to 255) that still counts as the same pixel                  |
| `IMAGE_OPTIMIZER_PIXEL_MAX_PERCENT`         | 0.1     | Share of differing pixels of a page above which it is a regression                             |
| `IMAGE_OPTIMIZER_ANIMATED_MAX_PERCENT`      | 5       | The same limit for `animated.png`, whose frames are captured at an arbitrary moment            |
| `IMAGE_OPTIMIZER_TIMING_MAX_MS`             | unset   | Absolute ceiling of the load time of one image, a regression also when there is no baseline    |
| `IMAGE_OPTIMIZER_TIMING_REGRESSION_PERCENT` | unset   | Largest slowdown of an image against the baseline in percent                                   |
| `IMAGE_OPTIMIZER_TIMING_MIN_VALID_PERCENT`  | 50      | Share of valid timing samples below which the timings are reported as degraded (no regression) |

While both timing thresholds are unset, timings are only recorded and listed in the summary. Set them in the `env` of the workflow after collecting reference data (below).

A missing baseline is reported as a warning annotation on the download step and in the summary. A run without a baseline (for example the first run on a branch before any run on `main` published one) passes automatically. On `main` that run becomes the baseline without review. The same happens when the lookup fails or the 90 day artifact has expired. A pull request whose visual change was approved is flagged again after the merge, because the baseline on `main` is still the old one. The environment `image-optimizer-visual-review` needs no change.

### Collecting reference timings (phase 2 prerequisite)

Timing thresholds should come from data, not guesses. A ceiling of about 3 s for large images is only an initial guess and must be checked against what is measured. Browser based timings collected earlier (run 48897368425) are discarded and not comparable, because they included bandwidth sharing between parallel image loads and browser cache hits.

`timings.json` has `schemaVersion: 2`, `mode: "sequential"`, a `warmup` entry and one entry per unique canonical URL in fetch order (`order`). URLs are deduplicated by path plus `canonicalizeQuery(query)`, because spellings such as an explicit `fp-y=0.5` or another parameter order share one CloudFront cache key and the second fetch would always be a hit. Only the first spelling is fetched, the others are listed in the optional `aliases` of that entry and their pages are added to `pages`. A URL whose query `canonicalizeQuery` rejects is its own key. `warmup` is a throwaway rendition of the first `<img>` path with a random `w` that no page requests, fetched before everything else. It pays DNS, TLS and the Lambda initialization, so order 0 is comparable to the other images. It is reported on its own, in the summary and in `--aggregate`, and never counts as a sample. The cold start is measured with a distinct URL and not by repeating a request with another `Accept`: the edge function normalizes `Accept` to `image/webp` or `*/*` before the cache lookup, so a second request with any other webp-capable `Accept` would be a cache hit. Each entry has `url`, `pages`, `accept` (`image` for `<img>` requests with the Chrome `Accept` header, `any` for the placeholders the page script loads with `fetch`, which send `*/*`), `status`, `bytes`, `headersMs` (until the response headers arrive), `totalMs` (until the body is read), `xCache`, `outcome` (the `X-Image-Optimizer` header) and `valid`. A sample is valid only for a 2xx status and an `x-cache` starting with `Miss`. Anything else (a hit, an error status, a network error) has `valid: false` and an `invalidReason`. Invalid samples are listed in a separate section of the summary, are not used for thresholds, deltas or `--aggregate`, and never set `regression`. Every request has a 60 s timeout, a request that exceeds it is an invalid sample. The gate stays fail-open on purpose, because `verify.ts` already fails the job on error statuses and a timing problem should not block a merge, but it is no longer silent: when fewer than `IMAGE_OPTIMIZER_TIMING_MIN_VALID_PERCENT` (default 50) of the samples are valid, `timings.ts` and `compare.ts` print a `::warning::`, the summary starts the timing section with a **Timings degraded** note and `compare.ts` sets the step output `timings` to `degraded` (`ok` or `missing` otherwise). `compare.ts` ignores a baseline `timings.json` without `schemaVersion: 2`, so deltas appear once `main` has published a baseline from the new format.

1. Trigger the workflow 8 to 10 times with `gh workflow run image-optimizer-integration.yml --ref <branch>`, spread over different times of day and at least two days, because first load latency varies with Lambda cold starts and the CloudFront edge that serves the runner. A branch without a baseline passes automatically, so these runs need no approval. `destroy` always runs.
2. Every run uploads `timings.json` inside `image-optimizer-screenshots`. Download them with `gh run download <id> -n image-optimizer-screenshots -D reference/run-<id>`.
3. From `packages/samples` run `bun imageOptimizer/compare.ts --aggregate reference/run-*`. It prints count, min, p50, p95 and max of `totalMs` and `headersMs` per image URL and over all images, the distribution of `X-Image-Optimizer` outcomes, the warm-up request of each run (the cold start: DNS, TLS and Lambda initialization) and the first requests (order 0 to 4) of each run, which come after the warm-up.
4. Choose `IMAGE_OPTIMIZER_TIMING_MAX_MS` (compared with `totalMs`) per image class from the p95 or the max plus a margin (for example 1.5 times the p95), and `IMAGE_OPTIMIZER_TIMING_REGRESSION_PERCENT` from the observed spread between runs (for example 2 times the p95 of the relative deviation from the median).

Tests: `bun run test` in `packages/samples` runs `imageOptimizer/*.test.ts` (URL collection, validity rule, timeout and failure paths, `compare.ts` with invalid samples and schema 1 files). They need no Chrome or AWS.

Limitations: sequential fetching does not measure concurrent load or bandwidth sharing, it measures the latency of one request at a time. Only the first fetch of a URL is a cache miss, so every canonical URL is fetched once and duplicates are removed. The screenshots run afterwards and may hit the cache, which no longer affects the timings.

One-time setup (done on 2026-12-04 in the dedicated account `packages-integ`, 782560728684, region `eu-central-1`, separate from the development account):

- The account has the GitHub OIDC provider (`token.actions.githubusercontent.com`, audience `sts.amazonaws.com`) and is bootstrapped with `cdk bootstrap aws://<account>/eu-central-1`.
- The role `image-optimizer-integ` is assumed by GitHub Actions through OIDC. The trust policy allows the subjects `repo:BeeSolve/packages:pull_request` and `repo:BeeSolve/packages:ref:refs/heads/*`. Its policy (`IntegPolicy`) allows `sts:AssumeRole` on the CDK deploy, file publishing and lookup roles of the account, `sts:GetCallerIdentity`, `ssm:GetParameter` on the bootstrap version parameter, and for `verifyLargeSources.ts` `s3:PutObject`, `s3:DeleteObject`, `s3:AbortMultipartUpload` and `s3:ListMultipartUploadParts` on `assets/verify/*` and `v1/assets/verify/*` of buckets named `imageoptimizerinteg*`, plus `s3:ListBucket` on those buckets. Store the role ARN as the repository secret `AWS_INTEG_ROLE_ARN`.
- The environment `image-optimizer-visual-review` with required reviewers (`gh api -X PUT repos/BeeSolve/packages/environments/image-optimizer-visual-review` with a `reviewers` list).
- Optional: make `visual-review` a required status check on `main`.

## Files

| Key                                                  | Purpose                                                                                            |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `assets/photos/01.jpeg` .. `04.jpeg`                 | Real photos, 4032x3024 to 5712x4284, `04.jpeg` is a portrait stored with EXIF orientation 6        |
| `assets/files/mislabelled.jpg`                       | A GIF under a `.jpg` key, reaches the function and is processed as a GIF                           |
| `assets/files/pixel.gif`, `logo.svg`, `document.pdf` | `pixel.gif` is processed (`.gif` is routed to the function), the others are served from the bucket |

## Verification

Run on 2026-11-26 against `SamplesImageOptimizer` in `eu-central-1`,
`@beesolve/lambda-bun-runtime` 4.10405.1, 2048 MB arm64.

| #   | Request                                                                         | Expected                                                                                                       | Result                             |
| --- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1   | `01.jpeg?w=300`, `Accept: image/webp`                                           | WebP 300x225, `X-Image-Optimizer: optimized`                                                                   | pass                               |
| 2   | `01.jpeg?w=300`, `Accept: */*`                                                  | JPEG 300x225                                                                                                   | pass                               |
| 3   | `01.jpeg?w=8000&h=8000&fit=max`                                                 | never enlarges, 4032x3024                                                                                      | pass                               |
| 4   | `04.jpeg?w=300` (EXIF orientation 6)                                            | portrait 300x400                                                                                               | pass                               |
| 5   | `?h=200&w=100`, then `?w=100&h=200`, then `?W=0100&H=200&utm_source=x&fit=clip` | first miss, then `Hit from cloudfront` twice                                                                   | pass                               |
| 6   | Chrome `Accept` then Firefox `Accept`                                           | second request is a cache hit                                                                                  | pass                               |
| 7   | `?w=100&w=150`                                                                  | last value wins, 150 wide                                                                                      | pass                               |
| 8   | `?crop=top`, `?fit=crop`, `?w=abc`                                              | 400 from the CloudFront Function (`FunctionGeneratedResponse`)                                                 | pass                               |
| 9   | `?w=9000`                                                                       | 400 from the function (limit 8192)                                                                             | pass                               |
| 10  | `/assets/photos%2F..%2F01.jpeg`                                                 | 400 from the CloudFront Function                                                                               | pass                               |
| 11  | `/assets/%2e%2e/secret.jpg`                                                     | CloudFront normalizes the path to `/secret.jpg` before routing, served by the default behavior, S3 answers 403 | pass, never reaches the function   |
| 12  | missing `photos/missing.jpg`                                                    | 404 without `X-Image-Optimizer`                                                                                | pass                               |
| 13  | `files/mislabelled.jpg?w=100`                                                   | GIF bytes unchanged, `Content-Type: image/gif`, `passthrough; reason=unsupported-format; format=gif`           | pass after fixing the content type |
| 14  | `files/pixel.gif`, `logo.svg`, `document.pdf`                                   | served from S3, no `X-Image-Optimizer`                                                                         | pass                               |
| 15  | `?w=200&fm=png`, `?fm=jpg&q=30` vs `q=90`                                       | PNG; JPEG 22 KB vs 68 KB                                                                                       | pass                               |
| 16  | `?placeholder=1`                                                                | `text/plain` data URL, 1.3 KB, `X-Image-Optimizer: placeholder`                                                | pass                               |
| 17  | `03.jpeg?rot=90&w=200`, `?w=300&h=300&fit=scale`, `?w=150&dpr=2`                | 200x267, 300x300, 300x225                                                                                      | pass                               |
| 18  | `w=250`, `260`, `270`, `480` on `02.jpeg` (5712x4284)                           | all served from the one 500 px intermediate, no new objects                                                    | pass, 160 to 200 ms per miss       |
| 19  | `w=600`, `w=1600`                                                               | one 1000 px and one 2000 px intermediate                                                                       | pass, 0.5 s and 1.2 s on a miss    |
| 20  | cache hit                                                                       |                                                                                                                | 68 ms                              |
| 21  | `w=1%301`                                                                       | decoded to `w=101` at the edge                                                                                 | pass                               |
| 22  | HEAD                                                                            | headers without body                                                                                           | pass                               |
| 23  | key `photos/ľšč mačka #1.jpeg`, percent-encoded URL                             | resized                                                                                                        | pass                               |
| 24  | keep-active ping through `aws lambda invoke`                                    | status 200, no function error, empty body, tag `keepActive=true`                                               | pass                               |
| 25  | Function URL called directly                                                    | 403 (OAC with `AWS_IAM`)                                                                                       | pass                               |

Function metrics over the 29 invocations of the run: no errors in the log group, p50 82 ms,
max 1.8 s (full-size re-encode of a 12 MP photo), max memory 155 MB, cold start (init) 98 to 106 ms.
Streaming with status code and headers (`InvokeMode.RESPONSE_STREAM`, OAC) works on the Bun runtime
4.10405.1.

Issues found and fixed during the run:

- The default behavior of the created distribution served the whole bucket. It now answers 404 from a CloudFront Function (`createImageOptimizerDistribution`), only `/{assetsPathPrefix}/*` is reachable.

- The function looked up the key without the assets prefix, while the S3 behavior serves the full key. The S3 key is now `{assetsPathPrefix}/{path}` for both.
- Passthrough used the stored content type (`image/jpeg` for the mislabelled GIF). It now uses the sniffed format.

## Format negotiation

WebP is served only when `Accept` lists `image/webp`. Browsers send that for `<img>`, CSS and
`<picture>` requests, but not when an image URL is opened directly in the address bar: that is a
document navigation (`Sec-Fetch-Dest: document`) with the HTML `Accept` header, so the original
format (JPEG) is returned. Use `<img>` or `curl -H "Accept: image/webp"` to check WebP output.

## Animations, crop, padding and background

Run on 2026-11-30 against `SamplesImageOptimizer` in `eu-central-1` (2048 MB arm64, native module built in Docker on Amazon Linux 2023), `bun run verify:imageOptimizer`: 39 of 39 checks pass. The checks cover everything in the first table (updated where behavior changed) and:

| Source                          | Request                                                           | Result                                                                                               |
| ------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Animated GIF 640x360, 24 frames | `?w=200`, `Accept: image/webp`                                    | animated WebP 200x113, 24 frames, `optimized`                                                        |
| Animated GIF                    | `?w=200`, `Accept: text/html,...`                                 | GIF 200x113, 24 frames                                                                               |
| Animated GIF                    | `?fit=crop&crop=left&w=100&h=100`                                 | WebP 100x100 (libwebp merges identical frames, so the frame count can drop)                          |
| Animated GIF                    | `?fit=fill&bg=ff0000&w=300&h=300`                                 | WebP 300x300, 24 frames                                                                              |
| Animated GIF                    | `?placeholder=1&w=200`                                            | `text/plain` data URL of the first frame                                                             |
| Animated WebP                   | `?fit=max&w=200`                                                  | animated WebP 200x113, 24 frames (before: passed through)                                            |
| Animated WebP                   | `?fm=jpg&w=200`                                                   | JPEG of the first frame (before: 422 and then passthrough)                                           |
| Still GIF                       | `?w=80`, `Accept: image/webp`                                     | still WebP 80x60                                                                                     |
| GIF stored as `mislabelled.jpg` | `?w=10`                                                           | GIF 10x10, `optimized` (before: passthrough)                                                         |
| Photo                           | `?fit=crop&w=300&h=300`, `crop=top&w=400&h=100`                   | exactly 300x300 and 400x100                                                                          |
| Photo                           | `?fit=fill&bg=ff0000&fm=png&w=300&h=300`                          | 300x300 PNG                                                                                          |
| PNG with transparency           | `?fit=fillmax&w=800&h=500&fm=png`                                 | 800x500 with alpha, image not enlarged                                                               |
| PNG with transparency           | `?fm=jpg`                                                         | JPEG, white where the PNG was transparent                                                            |
| PNG with transparency           | `?bg=ff0000&fm=png`                                               | PNG with the transparent area red                                                                    |
| any                             | `?fit=crop&w=100`, `?crop=faces&fit=crop&w=100&h=100`, `?blur=20` | 400 from the CloudFront Function                                                                     |
| 30 frame GIF 2000x2000, 13.9 MB | `?w=500` and `?w=1000`, `Accept: image/webp`                      | animated WebP 0.8 MB in 5.9 s and 1.7 MB in 7.2 s through CloudFront on a miss, GIF 2.35 MB in 5.4 s |

The keep-active ping through `aws lambda invoke` still returns without an error and the function still has the tag `keepActive=true`.

The visual test pages (`/assets/test/animated.html`, `alpha.html`, `photo-01.html` to `photo-04.html`) show every case with the original size, the current size and the change in percent. Reviewed in screenshots: animated GIF and WebP variants move and keep their transparency, crop positions pick the expected part of the photo, padding is centred or anchored with transparent, red and white bars, `background` fills transparent areas (also half transparent), JPEG output of transparent images is white.

Issues found during the run:

- The cache policy failed to create: CloudFront allows 10 query strings in an allow list, there are 11 parameters now. The policy forwards all query strings, the viewer request function still drops everything unsupported before the cache key is built.

## rect, chains, original, focal point and entropy

Run on 2026-12-02 against `SamplesImageOptimizer` in `eu-central-1` (shared-dev, 2048 MB arm64, native module built in Docker on Amazon Linux 2023, edge function 10,229 bytes), `bun imageOptimizer/verify.ts`: 106 of 106 checks pass (the 39 earlier checks plus 67 new ones). Deployed with `bun run deploy:imageOptimizer`. On 2026-12-03, after ADR-025 (`rect` on size buckets): 119 of 119 checks pass, including the 5 large source checks (whole 48 MP `rect` in 18 seconds, 1500 intermediate created by a `rect` with a resize and reused by a second region, 422 for the 51 MP original). On 2026-12-03, after ADR-026 (`maxOutputPixels`, native WebP encode): 126 of 126 checks pass. Seven are new: six for the output limit (`w=7000` of a 4032x3024 photo answers 400 with the body naming `maxOutputPixels`, `dpr=2&w=4000` is counted, an animation with `w=8000` answers 400, `fit=scale&w=5000&h=5000` at exactly 25 million pixels is served, `placeholder=1&w=8000` and `original=1` are not limited), and two in the large source checks (the whole 48 MP `rect` answers 400, `rect=0,0,8000,6000&w=5000` is served in 2.6 seconds instead of the old full-size `rect`).

| Feature                   | Request                                                                                                                                                                       | Result                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `rect` pixels             | `01.jpeg?rect=100,100,800,600`, `rect=1000,500,2000,1500&w=400`, `04.jpeg?rect=1000,1500,500,800`                                                                             | 800x600, 400x300, 500x800 (oriented 3024x4032)                                                                        |
| `rect` clamped            | `rect=3500,2500,2000,2000`, `rect=3000,0,5000,1000`, `rect=0,3000,100,100`                                                                                                    | 532x524, 1032x1000, 100x24                                                                                            |
| `rect` empty or malformed | `rect=4032,0,100,100`, `0,3024,100,100`, `1.0,0,0.5,0.5` (Lambda), `0,0,0,100`, `0,0,0.5,0.0`, three values, `top` as `x` (wrong axis), `1/2`, negative (CloudFront Function) | 400, the last six at the edge                                                                                         |
| `rect` with others        | `fit=crop`, `rot=90`, animated GIF                                                                                                                                            | 300x200, 200x400, 400                                                                                                 |
| `rect` content            | region `1000,500,400,300` against the same area of `rect=0,0,2000,1500`                                                                                                       | identical pixels                                                                                                      |
| Fractions and `full`      | `rect=0.25,0.25,0.5,0.5&w=400`, `0.5,0,full,full&w=300`, `0,0,full,0.5&w=400`, `100,200,0.5,0.5` mixed, `0.5,0.5,1.0,1.0` clamped                                             | 400x300, 300x450, 400x150, 300x300, 400x300                                                                           |
| Chains (SDK)              | ten chains from `imageUrl` with `source` (worked example: `fitBox 500`, `rect 0,50,500,250`, `fitBox 250x150` on photo 01 gives `rect=0,403,4032,2016&w=250&h=125`)           | every response has the size the chain computes (250x125, 300x300, 400x300, 300x225, 300x450, 200x400, 300x200, ...)   |
| `original=1`              | photo 01, `alpha.png`, `animated-large.gif`                                                                                                                                   | `X-Image-Optimizer: original`, stored content type, size and SHA-256 equal to the uploaded file                       |
| `original=1` combined     | `&w=100`, `fm=png`, `rect=...`                                                                                                                                                | 400 at the edge                                                                                                       |
| Focal point               | `crop=focalpoint&fp-x=0` against `fp-x=1` (300x300 PNG), `fp-z=3` against `fp-z=1`, `fp-x=0.5&fp-y=0.5`                                                                       | 300x300 each, 89,942 and 89,976 of 90,000 pixels differ, the centre point equals the plain `fit=crop` pixel for pixel |
| Focal point rejected      | `fp-x`, `fp-z` without `crop=focalpoint`, `crop=focalpoint` without `fit=crop`, `fp-x=1.5`, `fp-z=0.5`                                                                        | 400 at the edge                                                                                                       |
| `crop=entropy`            | photos 01 to 04, `fit=crop&w=400&h=400`; `02.jpeg` 800x300                                                                                                                    | 400x400 and 800x300, 200 (no 501), WebP, `optimized`; differs from the centre crop on all four photos                 |
| `crop=entropy` rejected   | with `fp-x`, without `fit=crop`, animated GIF                                                                                                                                 | 400                                                                                                                   |

Screenshots (`rect.png`, `focal.png`, `original.png`) were reviewed: rect cuts show the expected parts of the photos (clamped cases show the bottom right corner and the edge strips, `rot=90` turns the cut, fraction and pixel variants of the same region look the same), focal points move the window left and right on the landscape photo and up and down on the portrait, `fp-z=3` shows a magnified part around the tree, entropy crops move toward foliage and texture away from the centre and are not subject detection (ADR-019), and `original=1` shows the same pictures as the default with a size change of 0%.

Clean up with `bun run destroy:imageOptimizer`.

## Scripts

| Script                            | Purpose                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `scripts/compareIntermediates.ts` | Local visual comparison of direct resizes and resizes through intermediates (`bun imageOptimizer/scripts/compareIntermediates.ts`), the evidence behind the package's ADR-003                                                                                                                                                                                                              |
| `scripts/stripJpegMetadata.ts`    | Removes EXIF and other metadata segments from JPEGs without re-encoding, used for the photos in `photos/`                                                                                                                                                                                                                                                                                  |
| `scripts/measure.ts`              | Measures cache miss and hit latency and the Lambda `REPORT` figures per operation on a deployed stack (`bun imageOptimizer/scripts/measure.ts`, needs the `aws` CLI and the `shared-dev` profile). Copies the photos under `assets/measure/` of the source bucket and removes them and the intermediates they created afterwards. Results are the basis of ADR-022 of the image optimizer. |

## Local images

`cdk deploy -c localImages=true` (for example `bun run cdk:imageOptimizer deploy -c localImages=true`) sets `localImages: {}` on the `ImageOptimizer`, which adds the dev variant of the image optimizer Lambda, the `/_local/*` behavior and a `LocalImages` stack output. Without the flag the stack is unchanged. `.github/workflows/image-optimizer-local-integration.yml` deploys it this way on demand. See [Test images from your machine](../../image-optimizer/docs/how-to/test-local-images.md).
