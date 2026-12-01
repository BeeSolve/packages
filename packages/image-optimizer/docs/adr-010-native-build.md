# ADR-010: Native module build and distribution

## Status

Accepted

## Context

ADR-007 decided on a Rust N-API module, ADR-009 showed it loads and runs on the Lambda Bun runtime. It has to be built for Amazon Linux 2023 on arm64, shipped inside the npm package, and the build must keep working for contributors without a Rust toolchain.

## Decision

- The crate lives in `packages/image-optimizer/native/` (`Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml` pinned to an exact version, `src/`). Dependencies: `napi`, `gif`, `fast_image_resize`, `webp-animation` (libwebp) and `png`.
- `native/Dockerfile` builds on `amazonlinux:2023` and exports only `/native.node`. `build.ts` runs `docker build --platform linux/arm64 --output type=local` and copies the file to `dist/handler/native.node`, next to `handler.js`. `BunFunction` zips the whole directory of a `.js` entrypoint, so the binary is deployed without further configuration.
- `IMAGE_OPTIMIZER_NATIVE_BINARY` copies a prebuilt binary instead. CI builds it once on an arm64 runner (`image-optimizer-native.yml`, a reusable workflow that also runs the native tests with it) and the CI, publish and integration workflows download the artifact and set the variable. `IMAGE_OPTIMIZER_NATIVE=skip` leaves it out, `require` fails the build when it cannot be produced. Without Docker the build warns and continues.
- `src/native.ts` loads the binary with `process.dlopen` from the directory of the running bundle and validates the exports with Valibot. It returns `undefined` when the file is missing or cannot be loaded, and the pipeline falls back to the behavior before the module existed: animations pass through, `crop` and `fill` answer 501, a background that needs flattening is ignored.
- Tests that need the module use the host build (`cargo build --release` in `native/`) or `IMAGE_OPTIMIZER_NATIVE_PATH`, and skip with the module missing.

## Rationale

### 1. glibc

A binary built on a current Ubuntu runner can require a newer glibc than Amazon Linux 2023 (2.34) provides. Building in the Lambda base image is the only way to be sure, and Docker gives the same result on a macOS arm64 laptop and in CI.

### 2. Build once in CI

Compiling Rust (and libwebp in C) under QEMU on an x64 runner is slow. A native arm64 runner builds it in about a minute and the artifact is reused by the other jobs.

### 3. Graceful fallback

A missing or unloadable binary must not take the function down. Image requests that do not need it keep working.

## Consequences

- The published tarball grows by 1.3 MB (0.65 MB gzip). The binary is built from the commit that is published.
- A Rust toolchain version and `Cargo.lock` have to be maintained, and the crates need updates like any dependency. All licenses are MIT or Apache-2.0.
- The module only runs on Linux arm64. Local development of the animation path needs the host build.
- Size is 1.33 MB at `opt-level = 3`. `opt-level = "s"` measured 22 percent smaller in the spike (ADR-009) at an unmeasured speed cost, and can be revisited.
- The CI workflows were written without running them. `actions/download-artifact@v7` and the arm runner label are unverified until the first run.

## Alternatives Considered

### sharp

Covers animations, crop and padding at 19.8 MB (ADR-007).

### cargo-zigbuild on the x64 runner

Avoids Docker and QEMU, but cross-compiling libwebp and pinning the glibc version through Zig is more fragile than building in the target image.

### Optional dependency package per platform

Needed only if the module ran outside the Lambda. It ships one binary because it has no other consumer.
