# Native module spike (Task 11 and its follow-up)

Source and raw results for the Rust N-API animation module measured in `../native-module-lambda-results.md`. Not published to npm, not part of the build.

## Contents

- `Cargo.toml`, `build.rs`, `src/lib.rs`: the crate. Exports `transform` (GIF or animated WebP in, GIF or animated WebP out, resize every frame), `inspect` (header-only: format, size, frame count, duration, loop count), `pad`, `pixel`, `alphaStats`.
- `Dockerfile`: builds `gifmod.node` for linux/arm64 on Amazon Linux 2023.
- `lambda/app.ts`, `lambda/fn/handler.js`: throwaway CDK stack (four `BunFunction`s with 512, 1024, 2048 and 3008 MB) and the probe handler with the test cases.
- `generate-big-gif.ts`, `generate-photo-gif.ts`: generate the two large fixtures (30 frames of 2000x2000, 24 frames of 800x450 from a photo). Run them from `packages/samples` (they import `gifenc`).
- `raw/`: JSON responses of every Lambda invocation (`sweep-<memory>-<case>.json`, `e<n>.json` for the single error cases, `out-errors.json` is the run that aborted).

## Reproduce

```sh
docker build --platform linux/arm64 -t gifmod-spike .
docker create --name gm gifmod-spike && docker cp gm:/gifmod.node lambda/fn/gifmod.node && docker rm gm
# copy the fixtures from packages/samples/imageOptimizer/fixtures plus big.gif, photo.gif, photo.jpeg into lambda/fn
AWS_ACCOUNT=<account> cdk --app "bun lambda/app.ts" --profile <profile> deploy ImageOptimizerNativeSpike
aws lambda invoke --function-name <name> --payload '{"case":"photo"}' --cli-binary-format raw-in-base64-out out.json
```

Cases: `detection`, `functional`, `pad`, `largePad`, `photoPad`, `performance`, `photo`, `bigWebp`, `errors` (with `"index": n`).
