# WebP encode of large outputs on Lambda: spike results

Measured on 2026-12-03 for ADR-026. A throwaway Lambda stack (`ImageSpikeThrowaway`, deleted afterwards) in `shared-dev`, `eu-central-1`, arm64, the same Bun custom runtime (`@beesolve/lambda-bun-runtime`, Bun 1.4.5) as the image optimizer, one function per memory size. The account limit for Lambda memory is 3008 MB, a 4096 MB function was rejected by CloudFormation (`MemorySize ... less than or equal to 3008`), so 1024, 2048 and 3008 MB were measured.

## Method

- A spike native module (napi, `libwebp-sys2` 0.2 with libwebp 1.5, the same crate version as the production module, built with the production Dockerfile for linux/arm64) exposed `encodeWebp(png, options)` with the libwebp `WebPConfig` fields `quality`, `method`, `thread_level`, `segments`, `sns_strength`, `filter_strength`, `pass`, `partitions`, `partition_limit`, `preprocessing` and the encoder statistics (`block_count`, `PSNR`), and `synth(width, height)` (a high-entropy synthetic picture: six octaves of value noise plus per-pixel grain, as uncompressed PNG). The production module before ADR-026 had no still WebP encoder at all (`webp-animation` exposes `quality`, `method` and the lossy settings, not `thread_level`).
- The handler ran cases in a loop and reported, per repetition, wall time, output bytes, page faults (`getrusage`) and for the native variants the time of PNG decode, import, RGB to YUV conversion and `WebPEncode`. The `REPORT` line of every invocation gave `Duration`, `Max Memory Used` and `Init Duration`.
- Sources: the sample photo `01.jpeg` (4032x3024, 12 MP) resized to 4, 16, 25, 40, 48 and 64 megapixels (3:2, upscaled with `Bun.Image`), and the synthetic picture generated at each size. "Isolated" encodes start from an uncompressed PNG of the output (what the native transport uses), "real" encodes run the whole `Bun.Image` pipeline from the JPEG.
- Quality 45, 63, 75 and 90. PSNR is computed on RGB against the uncompressed input after decoding the output with `Bun.Image`.
- One repetition per cell for the matrix (every cell is also stable: repeated cells differed by less than 5 percent), three repetitions on a fresh instance and two warm repetitions for the cold and warm comparison. Several streams ran in parallel on different functions. The numbers are indicative.

## Where the time goes

`Bun.Image` produces the same bytes as libwebp with its default settings (`method` 4, `partition_limit` 0): 40 MP at quality 63 is 2,345,730 bytes from `Bun.Image` and 2,345,168 bytes from libwebp (the difference is the RGB to YUV conversion), and the block statistics match. So `Bun.Image` has no encoder of its own to blame.

Encode time of libwebp defaults, photo, quality 63, 2048 MB, native module (`encode_ms`), with the number of intra 4x4 and 16x16 macroblocks the encoder ended with:

| MP  | encode ms | ms per MP | bytes     | intra 4x4 macroblocks | intra 16x16 macroblocks |
| --- | --------- | --------- | --------- | --------------------- | ----------------------- |
| 4   | 683       | 171       | 565,548   | 14,121                | 1,741                   |
| 16  | 2,436     | 152       | 1,204,396 | 52,879                | 10,056                  |
| 25  | 3,705     | 148       | 1,535,868 | 80,577                | 17,471                  |
| 32  | 3,880     | 121       | 1,738,656 | 102,349               | 22,788                  |
| 36  | 4,372     | 121       | 1,874,776 | 114,767               | 26,453                  |
| 37  | 5,314     | 144       | 1,881,400 | 117,415               | 27,511                  |
| 38  | 10,219    | 269       | 1,921,922 | 117,022               | 31,658                  |
| 39  | 20,031    | 514       | 2,301,604 | 63,512                | 89,289                  |
| 40  | 20,439    | 511       | 2,345,168 | 65,484                | 91,171                  |
| 48  | 24,243    | 505       | 2,594,394 | 82,835                | 105,139                 |
| 64  | 31,742    | 496       | 3,073,478 | 113,069               | 137,648                 |

The time is linear up to 37 MP, then it is one pass (37 MP, 5.3 s), two passes (38 MP, 10.2 s) and four passes (39 MP, 20.0 s), and the encoder ends with half of the intra 4x4 macroblocks. The host (Apple M4 Pro) produces the same bytes and the same macroblock counts, only 3.5 to 4 times faster (25 MP at quality 90: 3.8 s against 14.8 s, 40 MP at quality 63: 4.9 s against 20.7 s, with `partition_limit` 70 0.95 s and 1.3 s), so the same cliff is there, at a size where it costs 5 seconds instead of 20.

## Root cause

The VP8 bitstream stores the prediction modes in "partition 0", which is limited to 512 KB (`VP8_MAX_PARTITION0_SIZE`, `1 << 19`). libwebp checks the size of partition 0 after each pass (`StatLoop` and `VP8EncLoop` in `src/enc/frame_enc.c`): when it is over the limit, it halves `max_i4_header_bits_` (the budget for intra 4x4 mode bits, which starts at `256 * 16 * 16` scaled by `partition_limit`) and **starts the whole pass over**, until the modes fit. A picture of 38 MP has about 148,000 macroblocks, 28 bits each fit into 512 KB, which is less than an intra 4x4 macroblock needs at a quality of 45 and above. So above a size that depends on quality and content the encoder runs two, four or more passes. Every pass costs about as much as the first one, and the file is smaller in the end (fewer intra 4x4 blocks). Setting `partition_limit` makes the starting budget small, so the passes are skipped:

Photo at 40 MP, quality 63, 2048 MB (default encode 20.4 s, 4 restarts):

| `partition_limit`  | encode ms | bytes           | PSNR against the default |
| ------------------ | --------- | --------------- | ------------------------ |
| 0 (default)        | 20,439    | 2,345,168       | 0                        |
| 50                 | 10,700    | about 2,345,000 | not measured             |
| 60                 | 5,677     | 2,184,998       | +0.3 dB                  |
| 70                 | 5,000     | 2,457,178       | 0.0 dB                   |
| 75                 | 4,500     | 2,497,912       | +0.1 dB                  |
| 80                 | 4,043     | 2,516,664       | +0.1 dB                  |
| 100 (no intra 4x4) | 2,700     | about 2,543,000 | not measured             |

(The PSNR differences come from the first run of the grid, which used an earlier PSNR function. The matrix below uses the final one.)

The times follow the number of passes left (4 restarts at 0, two fewer at 50, none from 70). From 70 the encode is one pass. `partition_limit` 70 to 80 costs 1 to 8 percent of file size at the same PSNR (5,000 ms and 2,457,178 bytes against 20,439 ms and 2,345,168 bytes, 4.1 times faster for 4.8 percent more bytes).

Rejected explanations, all tested:

- **Memory pressure or page faults.** Encodes of 5 to 30 seconds had 1,000 to 28,000 minor page faults (at most 110 MB of 4 KB pages), the cliff rows were not different in kind from the others, the cliff is at the same size at 1024, 2048 and 3008 MB, a function that has 5 times the memory it uses at 40 MP (`Max Memory Used` 406 MB for `Bun.Image`, 682 MB for the native path) shows the cliff, and a warm instance is as slow as a cold one.
- **The allocator.** The Rust module uses glibc `malloc`, `Bun.Image` uses its own allocator, both show the same cliff at the same size with identical bytes.
- **`Bun.Image`'s encoder choice.** Same bytes as plain libwebp, see above.
- **Lambda CPU.** The host shows the same pass count (same macroblock counts), see above.

## Matrix, 2048 MB

"Bun.Image webp" is the current path (decode, resize and encode from the JPEG for the photo, encode from the PNG for the synthetic picture), seconds and kilobytes of the output. "default" is libwebp with default settings fed from the PNG, which adds the PNG decode (0.1 to 0.4 s). Quality 45, 63, 75 and 90, the cliff is visible where a row jumps from about 0.15 s per MP to 0.5 s per MP.

### 01

| MP  | q   | Bun.Image webp (current) | libwebp default (method 4) | partition_limit 70 | method 2   | JPEG (Bun) |
| --- | --- | ------------------------ | -------------------------- | ------------------ | ---------- | ---------- |
| 4   | 45  | 0.7s 441K                | 0.7s 441K                  | 0.6s 491K          | 0.2s 464K  | 0.2s 536K  |
| 4   | 63  | 0.7s 553K                | 0.7s 552K                  | 0.6s 609K          | 0.3s 576K  | 0.2s 675K  |
| 4   | 75  | 0.8s 629K                | 0.7s 628K                  | 0.6s 688K          | 0.3s 651K  | 0.2s 829K  |
| 4   | 90  | 0.9s 1190K               | 0.8s 1190K                 | 0.6s 1253K         | 0.4s 1198K | 0.2s 1356K |
| 16  | 45  | 2.3s 948K                | 2.5s 948K                  | 2.1s 1132K         | 0.9s 1045K | 0.5s 1495K |
| 16  | 63  | 2.4s 1177K               | 2.5s 1176K                 | 2.1s 1397K         | 1.0s 1276K | 0.4s 1867K |
| 16  | 75  | 2.5s 1374K               | 2.6s 1373K                 | 2.2s 1616K         | 1.0s 1476K | 0.5s 2272K |
| 16  | 90  | 2.9s 2742K               | 3.0s 2741K                 | 2.3s 3029K         | 1.2s 2786K | 0.4s 3666K |
| 25  | 45  | 3.4s 1207K               | 3.7s 1207K                 | 3.2s 1473K         | 1.4s 1543K | 0.6s 2035K |
| 25  | 63  | 3.6s 1500K               | 3.8s 1500K                 | 3.3s 1825K         | 1.5s 1893K | 0.6s 2536K |
| 25  | 75  | 3.1s 1717K               | 3.9s 1716K                 | 2.8s 2072K         | 1.5s 2139K | 0.5s 3085K |
| 25  | 90  | 12.6s 3858K              | 14.8s 3858K                | 3.4s 3892K         | 1.8s 3877K | 0.6s 4973K |
| 40  | 45  | 4.9s 1568K               | 5.8s 1567K                 | 4.6s 1938K         | 2.0s 2063K | 0.7s 2808K |
| 40  | 63  | 15.3s 2291K              | 20.7s 2290K                | 5.2s 2400K         | 2.1s 2541K | 0.8s 3488K |
| 40  | 75  | 15.5s 2638K              | 21.1s 2638K                | 4.4s 2750K         | 2.2s 2910K | 0.7s 4235K |
| 40  | 90  | 17.5s 5060K              | 23.1s 5059K                | 5.3s 5128K         | 2.6s 5216K | 0.9s 6846K |
| 48  | 45  | 20.0s 2061K              | 24.1s 2060K                | 6.2s 2175K         | 2.3s 2314K | 1.0s 3182K |
| 48  | 63  | 20.6s 2534K              | 24.5s 2534K                | 6.2s 2660K         | 2.4s 2819K | 1.0s 3948K |
| 48  | 75  | 21.1s 2940K              | 25.2s 2940K                | 6.4s 3072K         | 2.5s 3255K | 0.9s 4787K |
| 48  | 90  | 23.3s 5649K              | 27.4s 5648K                | 6.3s 5733K         | 3.0s 5845K | 1.0s 7745K |
| 64  | 45  | 26.0s 2456K              | 31.4s 2455K                | 8.1s 2594K         | 2.9s 2755K | 1.2s 3877K |
| 64  | 63  | 27.0s 3002K              | 32.1s 3001K                | 7.5s 3159K         | 2.5s 3339K | 1.2s 4795K |
| 64  | 75  | 24.3s 3479K              | 28.0s 3478K                | 7.6s 3652K         | 3.1s 3865K | 1.1s 5805K |
| 64  | 90  | 27.5s 6807K              | 30.5s 6807K                | 8.3s 6916K         | 3.3s 7075K | 1.1s 9405K |

### synth

| MP  | q   | Bun.Image webp (current) | libwebp default (method 4) | partition_limit 70 | method 2    | JPEG (Bun)  |
| --- | --- | ------------------------ | -------------------------- | ------------------ | ----------- | ----------- |
| 4   | 45  | 0.5s 241K                | 0.7s 241K                  | 0.6s 241K          | 0.2s 263K   | 0.0s 274K   |
| 4   | 63  | 0.6s 434K                | 0.7s 434K                  | 0.7s 432K          | 0.3s 463K   | 0.0s 407K   |
| 4   | 75  | 0.6s 586K                | 0.8s 586K                  | 0.7s 580K          | 0.3s 615K   | 0.0s 583K   |
| 4   | 90  | 0.8s 1476K               | 0.9s 1476K                 | 0.8s 1440K         | 0.4s 1477K  | 0.0s 1314K  |
| 16  | 45  | 2.1s 1011K               | 2.6s 1011K                 | 2.5s 1009K         | 1.0s 1097K  | 0.1s 1088K  |
| 16  | 63  | 2.4s 1756K               | 2.9s 1756K                 | 2.8s 1751K         | 1.1s 1867K  | 0.1s 1616K  |
| 16  | 75  | 2.6s 2406K               | 3.1s 2406K                 | 2.9s 2385K         | 1.2s 2514K  | 0.1s 2321K  |
| 16  | 90  | 3.2s 5980K               | 3.6s 5980K                 | 3.1s 5841K         | 1.6s 5960K  | 0.1s 5239K  |
| 25  | 45  | 3.3s 1642K               | 4.1s 1642K                 | 3.9s 1638K         | 1.5s 1778K  | 0.2s 1697K  |
| 25  | 63  | 3.7s 2721K               | 4.6s 2721K                 | 4.3s 2711K         | 1.7s 2881K  | 0.2s 2522K  |
| 25  | 75  | 4.0s 3728K               | 4.9s 3728K                 | 4.5s 3693K         | 1.9s 3872K  | 0.2s 3623K  |
| 25  | 90  | 12.3s 9297K              | 12.3s 9297K                | 4.9s 9093K         | 2.6s 9266K  | 0.2s 8181K  |
| 40  | 45  | 4.8s 2625K               | 5.5s 2625K                 | 5.2s 2616K         | 1.9s 2847K  | 0.2s 2714K  |
| 40  | 63  | 5.1s 4349K               | 7.0s 4349K                 | 6.9s 4331K         | 2.6s 4612K  | 0.3s 4034K  |
| 40  | 75  | 6.0s 5958K               | 7.7s 5958K                 | 6.1s 5899K         | 2.3s 6200K  | 0.2s 5796K  |
| 40  | 90  | 22.0s 14524K             | 24.4s 14524K               | 7.1s 14500K        | 3.9s 14838K | 0.3s 13087K |
| 48  | 45  | 6.4s 3154K               | 7.9s 3154K                 | 7.5s 3144K         | 2.6s 3421K  | 0.3s 3257K  |
| 48  | 63  | 7.2s 5224K               | 8.7s 5224K                 | 8.3s 5202K         | 2.9s 5541K  | 0.3s 4841K  |
| 48  | 75  | 26.4s 7093K              | 32.3s 7093K                | 8.6s 7083K         | 3.3s 7449K  | 0.4s 6954K  |
| 48  | 90  | 27.7s 17443K             | 33.9s 17443K               | 8.0s 17423K        | 4.0s 17836K | 0.3s 15701K |
| 64  | 45  | 8.5s 4200K               | 10.6s 4200K                | 10.0s 4190K        | 3.3s 4566K  | 0.4s 4341K  |
| 64  | 63  | 30.0s 6942K              | 36.0s 6942K                | 11.1s 6938K        | 3.8s 7393K  | 0.4s 6451K  |
| 64  | 75  | 30.9s 9451K              | 36.4s 9451K                | 9.7s 9447K         | 3.6s 9945K  | 0.4s 9267K  |
| 64  | 90  | 34.7s 23262K             | 41.0s 23262K               | 11.5s 23285K       | 5.9s 23888K | 0.5s 20931K |

PSNR of `Bun.Image` default, `partition_limit` 70 and method 2, in dB (RGB against the PNG of the output):

```
photo 01
4MP:  q45 32.4/32.2/32.0  q63 34.0/33.7/33.6  q75 35.0/34.6/34.6  q90 40.6/40.2/40.1
16MP: q45 35.2/34.9/34.5  q63 36.6/36.3/35.9  q75 37.6/37.4/36.9  q90 42.2/41.9/41.7
25MP: q45 36.0/35.7/35.5  q63 37.4/37.1/36.8  q75 38.3/38.0/37.6  q90 42.4/42.4/42.3
40MP: q45 37.4/37.3/36.5  q63 38.4/38.4/37.7  q75 39.5/39.4/38.6  q90 43.0/42.9/42.9
48MP: q45 37.8/37.9/36.9  q63 38.7/38.7/38.0  q75 39.7/39.7/38.9  q90 43.3/43.2/43.1
64MP: q45 38.5/38.4/37.6  q63 39.5/39.6/38.6  q75 40.4/40.4/39.6  q90 43.7/43.7/43.6
synthetic: all within 0.1 dB
```

Findings from the matrix:

- **The cliff moves with quality and content.** Photo: 25 MP at quality 90 (12.6 s against 3.1 s at quality 75), 38 to 40 MP at quality 63 and 75, 48 MP at quality 45. Synthetic: 25 MP at quality 90, 48 MP at quality 75, 64 MP at quality 63, none at quality 45 up to 64 MP. Below the cliff, `partition_limit` 70 makes files 9 to 24 percent larger at 0.0 to 0.4 dB lower PSNR (it forbids intra 4x4 blocks that the encoder would have used), so it is not a general setting.
- **`method` 2 is 2 to 3 times faster than 4 below the cliff and 5 to 10 times faster in it** (64 MP: 2.5 to 3.3 s), files are 5 to 31 percent larger at 0.1 to 0.9 dB lower PSNR. `method` 0 and 1 are faster still but **fail with libwebp error 6 (`PARTITION0_OVERFLOW`, empty output) from 25 MP at quality 90** because they do not restart. `method` 3 is as slow as 4. `method` 6 is 1.5 to 2 times slower than 4 (25 MP at quality 63: 5.5 s against 3.8 s), files are 1 to 2 percent smaller, and the cliff is the same (25 MP at quality 90: 24.7 s).
- **`thread_level` 1 has no consistent effect** (identical times at 1024 and 3008 MB, within the 15 percent noise at 2048 MB). libwebp threads only the alpha plane and the loop filter, the macroblock loop is single threaded. More memory does not help: 3008 MB was as slow as 2048 MB, 1024 MB was 1.4 to 1.7 times slower (0.58 vCPU).
- **JPEG is 3 to 40 times faster than WebP and not affected.** `Bun.Image` encodes 64 MP in 1.1 to 1.2 s from the JPEG source (0.4 s from the PNG), at 1.3 to 1.7 times the WebP bytes. There is no JPEG encoder in the native module.
- **The uncompressed PNG transport is cheap.** `png(compressionLevel 0)` of the resized image took 0.2 s (4 MP), 0.4 s (16 MP), 0.8 s (40 MP), 1.4 s (64 MP) and 16, 63, 157, 250 MB of output. Decoding it in Rust took less than 0.1 s.

## Memory sizes

Seconds and kilobytes, 1024 : 2048 : 3008 MB, photo, `-` is an out of memory kill (`Runtime.OutOfMemory`, `Max Memory Used` 1022 MB):

```

webp_real
4MP: 1024:1.2s 553K  2048:0.7s 553K  3008:0.9s 553K  ||  1024:1.3s 1190K  2048:0.9s 1190K  3008:1.0s 1190K
16MP: 1024:3.5s 1177K  2048:2.4s 1177K  3008:2.8s 1177K  ||  1024:4.1s 2742K  2048:2.9s 2742K  3008:3.2s 2742K
25MP: 1024:5.2s 1500K  2048:3.6s 1500K  3008:4.1s 1500K  ||  1024:18.3s 3858K  2048:12.6s 3858K  3008:14.3s 3858K
40MP: 1024:24.9s 2291K  2048:15.3s 2291K  3008:18.5s 2291K  ||  1024:28.1s 5060K  2048:17.5s 5060K  3008:21.0s 5060K
64MP: 1024:38.6s 3002K  2048:27.0s 3002K  3008:29.0s 3002K  ||  1024:43.4s 6807K  2048:27.5s 6807K  3008:33.3s 6807K

jpg_real
4MP: 1024:0.3s 675K  2048:0.2s 675K  3008:0.3s 675K  ||  1024:0.3s 1356K  2048:0.2s 1356K  3008:0.3s 1356K
16MP: 1024:0.7s 1867K  2048:0.4s 1867K  3008:0.6s 1867K  ||  1024:0.7s 3666K  2048:0.4s 3666K  3008:0.6s 3666K
25MP: 1024:0.9s 2536K  2048:0.6s 2536K  3008:0.8s 2536K  ||  1024:0.9s 4973K  2048:0.6s 4973K  3008:0.8s 4973K
40MP: 1024:1.2s 3488K  2048:0.8s 3488K  3008:1.1s 3488K  ||  1024:1.1s 6846K  2048:0.9s 6846K  3008:1.2s 6846K
64MP: 1024:1.8s 4795K  2048:1.2s 4795K  3008:1.6s 4795K  ||  1024:1.8s 9405K  2048:1.1s 9405K  3008:1.7s 9405K

native_iso m4
4MP: 1024:1.1s 552K  2048:0.7s 552K 35.2dB  3008:0.8s 552K  ||  1024:1.2s 1190K  2048:0.8s 1190K 41.8dB  3008:0.9s 1190K
16MP: 1024:3.8s 1176K  2048:2.5s 1176K 37.8dB  3008:2.9s 1176K  ||  1024:4.3s 2741K  2048:3.0s 2741K 43.5dB  3008:3.3s 2741K
25MP: 1024:5.7s 1500K  2048:3.8s 1500K 38.6dB  3008:4.2s 1500K  ||  1024:21.4s 3858K  2048:14.8s 3858K 43.6dB  3008:15.7s 3858K
40MP: 1024:30.0s 2290K  2048:20.7s 2290K 39.6dB  3008:21.9s 2290K  ||  1024:33.3s 5059K  2048:23.1s 5059K 44.3dB  3008:24.4s 5059K
64MP: 1024:-  2048:32.1s 3001K 39.5dB  3008:34.6s 3001K  ||  1024:-  2048:30.5s 6807K 44.9dB  3008:38.6s 6807K

native_iso m4 t1
4MP: 1024:1.0s 552K  2048:0.7s 552K  3008:0.8s 552K  ||  1024:1.2s 1190K  2048:0.8s 1190K  3008:0.9s 1190K
16MP: 1024:3.7s 1176K  2048:2.5s 1176K  3008:2.8s 1176K  ||  1024:4.3s 2741K  2048:2.9s 2741K  3008:3.2s 2741K
25MP: 1024:5.6s 1500K  2048:3.8s 1500K  3008:4.1s 1500K  ||  1024:21.4s 3858K  2048:14.7s 3858K  3008:15.6s 3858K
40MP: 1024:29.8s 2290K  2048:17.5s 2290K  3008:21.8s 2290K  ||  1024:33.4s 5059K  2048:23.1s 5059K  3008:24.3s 5059K
64MP: 1024:46.4s 3001K  2048:27.2s 3001K  3008:34.3s 3001K  ||  1024:51.7s 6807K  2048:33.4s 6807K  3008:37.9s 6807K

native_iso m4 L70
4MP: 1024:0.9s 609K  2048:0.6s 609K 33.7dB  3008:0.6s 609K  ||  1024:1.0s 1253K  2048:0.6s 1253K 40.2dB  3008:0.7s 1253K
16MP: 1024:3.1s 1397K  2048:2.1s 1397K 36.3dB  3008:2.4s 1397K  ||  1024:3.3s 3029K  2048:2.3s 3029K 41.9dB  3008:2.5s 3029K
25MP: 1024:4.8s 1825K  2048:3.3s 1825K 37.1dB  3008:3.6s 1825K  ||  1024:5.0s 3892K  2048:3.4s 3892K 43.6dB  3008:3.7s 3892K
40MP: 1024:7.6s 2400K  2048:5.2s 2400K 39.6dB  3008:5.7s 2400K  ||  1024:7.6s 5128K  2048:5.3s 5128K 44.2dB  3008:5.8s 5128K
64MP: 1024:11.9s 3159K  2048:7.5s 3159K 39.6dB  3008:9.3s 3159K  ||  1024:11.9s 6916K  2048:8.3s 6916K 44.9dB  3008:9.2s 6916K

native_iso m4 t1 L70
4MP: 1024:0.8s 609K  2048:-  3008:0.6s 609K  ||  1024:0.9s 1253K  2048:-  3008:0.7s 1253K
16MP: 1024:3.1s 1397K  2048:-  3008:2.4s 1397K  ||  1024:3.3s 3029K  2048:-  3008:2.5s 3029K
25MP: 1024:4.7s 1825K  2048:-  3008:3.6s 1825K  ||  1024:4.9s 3892K  2048:-  3008:3.7s 3892K
40MP: 1024:7.5s 2400K  2048:-  3008:5.7s 2400K  ||  1024:7.7s 5128K  2048:-  3008:5.8s 5128K
64MP: 1024:11.9s 3159K  2048:-  3008:9.1s 3159K  ||  1024:11.9s 6916K  2048:-  3008:9.1s 6916K

native_iso m2
4MP: 1024:0.4s 576K  2048:0.3s 576K 34.8dB  3008:0.3s 576K  ||  1024:0.5s 1198K  2048:0.4s 1198K 41.4dB  3008:0.4s 1198K
16MP: 1024:1.4s 1276K  2048:1.0s 1276K 37.1dB  3008:1.1s 1276K  ||  1024:1.7s 2786K  2048:1.2s 2786K 42.9dB  3008:1.4s 2786K
25MP: 1024:2.1s 1893K  2048:1.5s 1893K 38.0dB  3008:1.7s 1893K  ||  1024:2.6s 3877K  2048:1.8s 3877K 43.6dB  3008:2.1s 3877K
40MP: 1024:3.0s 2541K  2048:2.1s 2541K 38.9dB  3008:2.5s 2541K  ||  1024:3.7s 5216K  2048:2.6s 5216K 44.1dB  3008:3.0s 5216K
64MP: 1024:4.5s 3339K  2048:2.5s 3339K 38.6dB  3008:3.8s 3339K  ||  1024:5.5s 7075K  2048:3.3s 7075K 43.6dB  3008:4.5s 7075K

```

## Cold and warm instances

Three fresh instances per memory size and case (configuration change before the first call), the first call of an instance is cold, the next two are warm. Medians in ms: wall time of the case, `Duration`, `Init Duration`, `Max Memory Used`:

```
memory | case | cold n | cold ms med | warm ms med | cold dur | warm dur | init med | maxMem(cold) | maxMem(warm) | errors
1024 | decode_src_p0-40 | 3 | 348 | 239 | 382 | 242 | 112 | 193 | 213 | 0
1024 | png0_real-40 | 3 | 2016 | 1577 | 2046 | 1582 | 106 | 588 | 590 | 0
1024 | webp_real-16-q75 | 3 | 4484 | 4261 | 4526 | 4277 | 119 | 237 | 249 | 0
1024 | webp_real-40-q63 | 3 | 29787 | 29462 | 29848 | 29488 | 523 | 406 | 409 | 0
1024 | jpg_real-40-q75 | 3 | 1826 | 1545 | 1858 | 1548 | 118 | 352 | 356 | 0
1024 | native_L70-40-q63 | 3 | 10973 | 10424 | 11018 | 10438 | 120 | 633 | 732 | 0
2048 | decode_src_p0-40 | 3 | 208 | 141 | 230 | 145 | 116 | 212 | 270 | 0
2048 | png0_real-40 | 3 | 1153 | 926 | 1173 | 930 | 108 | 589 | 619 | 0
2048 | webp_real-16-q75 | 3 | 2217 | 2511 | 2245 | 2513 | 111 | 247 | 255 | 0
2048 | webp_real-40-q63 | 3 | 14956 | 17308 | 15006 | 17317 | 120 | 406 | 409 | 0
2048 | jpg_real-40-q75 | 3 | 1021 | 859 | 1050 | 861 | 107 | 353 | 364 | 0
2048 | native_L70-40-q63 | 3 | 6351 | 5674 | 6363 | 5679 | 120 | 682 | 757 | 0
3008 | decode_src_p0-40 | 3 | 175 | 120 | 195 | 122 | 108 | 206 | 271 | 0
3008 | png0_real-40 | 3 | 954 | 740 | 974 | 745 | 103 | 575 | 647 | 0
3008 | webp_real-16-q75 | 3 | 2164 | 2097 | 2191 | 2099 | 110 | 247 | 256 | 0
3008 | webp_real-40-q63 | 3 | 14513 | 14449 | 14532 | 14452 | 112 | 407 | 412 | 0
3008 | jpg_real-40-q75 | 3 | 868 | 788 | 893 | 791 | 110 | 354 | 363 | 0
3008 | native_L70-40-q63 | 3 | 5346 | 5066 | 5358 | 5070 | 115 | 716 | 786 | 0

```

The cold start is the `Init Duration` of about 110 ms, which is not part of `Duration`. Cold and warm calls of the same case differ by less than the noise (single instances varied by up to 15 percent, a cold call was sometimes faster). The high water mark of `Max Memory Used` is per instance, it does not shrink between calls.

## Not measured

- A 4096 MB function (account limit 3008 MB).
- Native JPEG encoding (the module has no JPEG encoder). Not needed, `Bun.Image` is fast.
- libwebp `method` 5, `use_sharp_yuv`, `filter_strength`, `autofilter` and `pass` above 1 (all of them cost time, none removes the restarts).
- `segments` 1: faster at 25 MP and quality 90 (4.1 s against 14.7 s on the photo) because a single segment needs fewer mode bits, but the file is 10 percent smaller, so quality changes more than with `partition_limit` (PSNR not measured), and it did not help on the synthetic picture (15.0 s and 28.8 s at 25 and 48 MP).
