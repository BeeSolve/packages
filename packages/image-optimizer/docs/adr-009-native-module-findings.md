# ADR-009: Native module findings

## Status

Accepted

## Context

ADR-007 decides on a custom Rust N-API module and ADR-008 measured a prototype on macOS arm64 only. Before wiring it into the build (Task 12) the open questions were: does it build and load on Linux arm64 with the glibc of Amazon Linux 2023, what do the Linux sizes look like, what does `Bun.Image` do with animated WebP, and what does processing an animation cost in memory and time.

## Findings

Measured on 2026-11-30. The build and the probes ran in `public.ecr.aws/amazonlinux/amazonlinux:2023` (linux/arm64, the Lambda base) on an Apple silicon machine with Bun 1.4.5 (the version the `1.4` runtime alias resolves to). Spike sources are in `packages/image-optimizer/spikes/native/` (deleted when Task 11 was closed, the prototype source is in ADR-008).

### Build and size (verified)

- `cargo build --release --features padwebp` inside the Amazon Linux 2023 image builds in 28 seconds from a cold crate cache (rustup minimal profile, `gcc`, `gcc-c++`, `make`, `cmake`). No cross-compilation toolchain is needed on an arm64 host. On an x64 host (GitHub-hosted `ubuntu-latest`) the same Dockerfile needs `--platform linux/arm64` under QEMU, or a `ubuntu-24.04-arm` runner. Task 12 decides.
- Stripped binary: 1,193,032 bytes (1.14 MB), 541,086 bytes gzip. macOS measured 1.06 MB and 0.50 MB (ADR-008), so the estimate held.
- Dynamic dependencies: `libgcc_s`, `libm`, `libc` only. The highest glibc symbol version is `GLIBC_2.34`, which is what Amazon Linux 2023 ships. No libwebp or other system library is required at runtime (statically linked by `libwebp-sys`).

### Loading and cost (verified in the container, not on Lambda)

- `require("./gifmod.node")` works on Bun 1.4.5 Linux arm64 and exports `pad` and `transform`. Load time 1.9 ms, process RSS 30 MB before and 36 MB after a small transform.
- A bundle built with `bun build --target bun` keeps `require(path)` external when the path is computed at runtime (`new URL("./native.node", import.meta.url).pathname`), so the binary can ship next to `dist/handler/handler.js`.
- `transform` on the 640x360 fixture GIF: 48,938 bytes in, 50,688 bytes out (GIF at 200x112), 32,790 bytes as animated WebP.
- 30 frames of 2000x2000 (13.9 MB GIF) to 500x500: GIF output 2.35 MB in 1.6 s, animated WebP output 0.82 MB in 1.0 s. Peak RSS 578 MB (GIF) and 591 MB (WebP). The prototype holds every composited frame (16 MB each) before resizing, so memory grows with frames x width x height. The header limit planned in ADR-007 is required, and it should be sized against the Lambda memory: at the default 2048 MB, about 100 frames of 2000x2000 would not fit, 30 fit with margin. Resizing each frame as it is decoded would cut the peak to about one frame plus the output, and is an implementation detail for Task 13.

### Input formats

- The prototype `transform` decodes GIF only. An animated WebP input fails with `malformed GIF header`. Task 13 needs a WebP animation decoder (`webp-animation` also decodes).
- `Bun.Image` on animated WebP: `metadata()` succeeds (640x360, format `webp`) and reports nothing about animation, but decoding fails with `ERR_IMAGE_DECODE_FAILED`. This is the cause of the 422 found in Task 10. Animation therefore has to be detected from the bytes: the `ANIM` chunk of the VP8X container for WebP, and more than one image descriptor for GIF.
- `Bun.Image` on an animated GIF: `metadata()` succeeds (640x360, format `gif`), decodes the first frame only (ADR-007).

### Deployed on Lambda (verified)

A throwaway `BunFunction` (Bun CMR, `1.4` alias, arm64, 2048 MB, `eu-central-1`, account shared-dev) with `gifmod.node` and the fixtures in the same directory as the `.js` entrypoint. `BunFunction` zips the whole entrypoint directory, so the binary ships by sitting next to `handler.js`. Two invocations, the first a cold start. The stack was destroyed afterwards.

- The addon loads on the Lambda runtime. `Bun.version` is 1.4.5, exports are `pad` and `transform`, module load 11 ms, total `Init Duration` 115 ms.
- The 640x360 fixture resized to 200x112 takes 78 to 95 ms as GIF and 91 to 110 ms as animated WebP, with the same output sizes as in the container (50,688 and 32,790 bytes).
- 30 frames of 2000x2000 to 500x500 takes 3.1 to 3.3 s as GIF and 2.6 to 2.8 s as animated WebP, about 3 times the container time (2048 MB is about 1.2 vCPU). Peak RSS 568 to 623 MB, `Max Memory Used` 631 to 659 MB.
- `Bun.Image` on animated WebP behaves as in the container: `metadata()` succeeds, decoding fails with `ERR_IMAGE_DECODE_FAILED`.

### Follow-up round: full test on Lambda with a WebP decoder (verified)

Full measurements, fixtures, raw JSON and the spike source are in `docs/research/native-module-lambda-results.md` and `docs/research/native-module-spike/`. Summary of what changed the plan:

- The prototype gained an animated WebP decoder (`webp-animation`/libwebp) and a header-only `inspect`. WebP to WebP and WebP to GIF work and keep frame count, dimensions, duration, loop count and transparency (binary 1.14 MB, 0.55 MB gzip).
- Realistic animation (800x450, 24 frames, 6 MB GIF): resized to 400 wide in 0.5 to 0.6 s at 2048 MB, output 35 percent of the input as GIF and 10 percent as animated WebP.
- GIF output is not always smaller: no frame differencing, so small flat inputs and same-size re-encodes grow (up to 134 percent and more). Task 13 must not return a GIF larger than the input, and prefers animated WebP.
- Memory: 30 frames of 2000x2000 need about 670 MB and die with `Runtime.OutOfMemory` at 512 MB. Realistic animations need about 150 MB. Time scales with memory up to about 1769 MB, 3008 MB gains about 10 percent over 2048 MB.
- Safety: a 0x0 target returns an invalid GIF, and a 70000x70000 target aborts the whole Lambda process (`panic = "abort"`). Dimensions and frames x width x height must be validated before every native call.
- Pad with a background colour and anchor works, but the lossless WebP transport costs about 1.6 s for a 1500x1500 photo box. Task 14 measures cheaper transports first.

Go for Tasks 12 to 15. The addon builds on Amazon Linux 2023 arm64, loads on the Lambda Bun runtime and runs correctly there. The Task 12 loader still returns `undefined` when loading fails (macOS, tests, a broken package) and the pipeline then falls back to the current behavior.

## Consequences

- Task 13 needs a WebP animation decoder, and the GIF decoder should resize frames as it goes.
- Animation detection happens in the sniff step from header bytes, not through `Bun.Image`.
- Animation limits (frames x width x height) must be sized against the function's memory and documented, and the construct should expose them. At 2048 MB a 30 frame 2000x2000 animation took 3 s and 660 MB, so the function timeout (30 s default) is not the limiting factor, memory is.

## Alternatives Considered

### Deploy first, decide later

Rejected for the build, glibc and load questions: a container answered them in minutes. The deployed check was still needed for the Lambda sandbox and vCPU timing.

## Follow-up

The implementation is described in ADR-010 (build), ADR-011 (animations), ADR-012 (background, padding, PNG transport) and ADR-013 (crop). The lossless WebP transport mentioned above was replaced by PNG (ADR-012).

Note 2026-12-03: the 3 s and 660 to 670 MB figures in this ADR are from the early prototype. ADR-022 measured 1.7 s and 156 MB on the deployed function.
