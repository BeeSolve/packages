# Focal point and object detection service

## Status: Not started. Sizes, load and inference times measured in an Amazon Linux 2023 arm64 container on 2026-12-01 (not on Lambda). Prices verified from the AWS Price List API (eu-central-1). Lambda timing and detection quality are still open (Task 1)

## Problem Statement

`fp-x` and `fp-y` (see `.kiro/plans/image-optimizer-rect-and-chain.md`) need coordinates from somewhere. Nobody wants to place them by hand for every upload. A detection service finds faces and objects in an original image and returns coordinates as JSON. The consumer decides what to do with them (store them, pass them to `generateUrl`).

The service is deliberately separate from `@beesolve/image-optimizer`:

- The optimizer is a Bun Lambda with a 1.3 MB native addon and a cold start of about 115 ms (ADR-009). A model must not enter that path.
- The detector is a black box: input is an image, output is JSON. It does not need Bun, Node or the optimizer's native module. It is a standalone Rust binary on `provided.al2023` (arm64) with its own runtime and models. Nothing from `packages/image-optimizer/native` is reused.

It is a new package (name to decide, for example `@beesolve/image-analysis`), with the usual motivation ADR.

## Output (one shape for every provider)

All coordinates are fractions of the original image (0 to 1), so they stay valid for any size or crop the optimizer later produces. Only the original is analysed, everything else is derived.

```json
{
  "width": 4032,
  "height": 3024,
  "focalPoint": { "x": 0.42, "y": 0.31 },
  "faces": [
    {
      "box": { "x": 0.38, "y": 0.22, "width": 0.12, "height": 0.18 },
      "confidence": 0.99,
      "landmarks": {
        "leftEye": { "x": 0, "y": 0 },
        "rightEye": {},
        "nose": {},
        "leftMouth": {},
        "rightMouth": {}
      }
    }
  ],
  "objects": [
    {
      "label": "person",
      "box": { "x": 0.3, "y": 0.1, "width": 0.4, "height": 0.8 },
      "confidence": 0.97
    }
  ]
}
```

- Multiple faces and objects are returned, all above a confidence threshold. Yes, detectors return several boxes per image.
- `focalPoint` is computed, not detected: weighted centre of the faces (by area and confidence), falling back to the largest or most confident object, falling back to nothing (the field is omitted) so the caller can use `crop=entropy` or the image centre. The rule is documented and covered by tests.
- `landmarks` exist only for providers that return them (Rekognition `DetectFaces`, the derronqi YOLOv8 face model). The measured Hugging Face YOLOv8n face model returns boxes only.

## Providers (user can choose, routed by configuration)

| Provider                                          | Where it runs | Returns (verified)                                                                                                                                       | Licence                                                                 |
| ------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Rekognition `DetectFaces`                         | AWS API       | Up to the 100 largest faces: bounding box, confidence, landmarks, pose, quality. Best on frontal faces                                                   | AWS service                                                             |
| Rekognition `DetectLabels`                        | AWS API       | Labels with confidence, plus `Instances` with bounding boxes for object labels (for example "Mobile Phone"), none for scene labels (for example "Urban") | AWS service                                                             |
| YOLOv8n general (ONNX in the Rust Lambda)         | `tract`       | 80 COCO classes, output tensor `[1, 84, 8400]` (4 box values + 80 class scores for 8,400 candidates), NMS done in our code                               | AGPL-3.0 (Ultralytics) or Ultralytics Enterprise licence                |
| YOLOv8n face (ONNX in the Rust Lambda)            | `tract`       | One class "face", output `[1, 5, 8400]` (box + score), no landmarks. Measured with `arnabdhar/YOLOv8-Face-Detection`                                     | AGPL-3.0 (model card)                                                   |
| YOLOv8 face with landmarks (derronqi/yolov8-face) | `tract`       | Box, score and 5 landmarks. Used by tract's `face_detection_yolov8onnx_example`. Weights are on Google Drive, not measured                               | GPL-3.0 (repository licence)                                            |
| `rustface` (SeetaFace)                            | Rust, no ONNX | Frontal face boxes with a score                                                                                                                          | BSD-2-Clause, model file `seeta_fd_frontal_v1.0.bin` is 1,209,904 bytes |

Rekognition limits (verified): JPEG and PNG only, so WebP uploads must be converted first (for example by fetching the original through the image optimizer with `fm=jpg`). S3 object up to 15 MB, bytes up to 5 MB, at least 80x80 pixels, a face must be at least 40x40 pixels in a 1920x1080 image. Each API call is billed as one image, so faces and labels for one photo count as two.

Default provider: Rekognition, because it needs no model and no licence decision. The in-Lambda YOLO provider is selectable per deployment or per request.

## Measurements (2026-12-01)

Probe: Rust, `tract-onnx` 0.23.11, release build with LTO, `codegen-units = 1`, `strip`, `panic = "abort"`, built and run in `public.ecr.aws/amazonlinux/amazonlinux:2023` (linux/arm64) on Apple silicon, with `--cpus=1` and `--cpus=2`, 2 GB memory limit. Input tensor 1x3x640x640. Models exported with Ultralytics to ONNX (opset 17). Probe source and models were in `/tmp/detect-spike` and `~/tmp-detect-spike` on the author's machine, Task 1 moves the probe into the package.

| Item                                     | Value                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Binary (tract runtime + probe), stripped | 16,214,352 bytes (16.2 MB), 6,405,204 bytes gzip                                                  |
| Dynamic dependencies                     | `libgcc_s`, `libm`, `libc` only                                                                   |
| `yolov8n.onnx` (general)                 | 12,851,104 bytes, 11,057,402 gzip (the `.pt` is 6.5 MB)                                           |
| `face.onnx` (YOLOv8n face)               | 12,265,683 bytes, 10,543,427 gzip                                                                 |
| Lambda zip with binary and both models   | 27,992,954 bytes (28 MB), 39 MB unzipped. Fits the 50 MB direct upload and 250 MB unzipped limits |
| Model load (parse)                       | 9 to 15 ms                                                                                        |
| Optimize to runnable                     | 61 to 72 ms                                                                                       |
| Inference, one 640x640 image             | general 117 to 126 ms, face 109 to 110 ms                                                         |
| 2 CPUs instead of 1                      | no change (the probe runs single-threaded)                                                        |
| Peak RSS                                 | 53 to 56 MB                                                                                       |

A cold start pays about 80 ms per model on top of the Lambda init, and one analysis with both models is about 230 ms of compute in the container. ADR-009 of the image optimizer measured CPU-bound Rust on Lambda at 2048 MB as about 3 times slower than the same container, so roughly 0.7 s per image with both models is expected on Lambda. That is an extrapolation, Task 1 measures it. Decoding the original and letterboxing it to 640x640 comes on top and is not measured yet.

Corrections to earlier estimates in this conversation: the tract runtime is 16.2 MB (not about 8 MB), and the ONNX models are about 12.5 MB each (not 6 MB). NNEF conversion or fp16 weights may shrink them, not measured.

## Cost per image (eu-central-1, AWS Price List API, 2026-12-01)

| Provider                                    | Price                                                                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rekognition `DetectFaces` or `DetectLabels` | $0.0012 per image for the first 1 million images per month, $0.00096 from 1 to 5 million. Both calls for one photo: $2.40 per 1,000 photos                   |
| Rust Lambda with both YOLO models           | arm64 $0.0000133334 per GB-second + $0.20 per million requests. Assuming 1 s per image (see above): $0.0135 per 1,000 photos at 1,024 MB, $0.027 at 2,048 MB |

With these assumptions the in-Lambda provider is about 90 (2,048 MB) to 180 (1,024 MB) times cheaper per photo than Rekognition, at the cost of shipping a model and solving its licence.

## Licences (blocker for bundling)

- Ultralytics YOLO is AGPL-3.0 or an Ultralytics Enterprise licence (README: the enterprise licence is for "development and production use ... bypassing the open-source requirements of AGPL-3.0"). The Hugging Face face model is AGPL-3.0, derronqi/yolov8-face is GPL-3.0.
- Bundling AGPL or GPL weights in a published MIT package needs a legal decision. Default: the package ships the runtime and post-processing (letterbox, NMS, focal point) and the consumer supplies the ONNX file (bring your own model, a construct prop pointing at a local file or S3 object). The docs list which models are known to work and their licences.
- Task 1 searches for permissively licensed face and object models (Apache-2.0, MIT) that run on `tract` and measures them with the same probe.

## Research notes

- `tract` (Sonos) loads ONNX and NNEF, runs on ARM CPUs, is Apache-2.0 or MIT, and recommends converting ONNX to NNEF at build time so the runtime ships only `tract-core` and `tract-nnef` (no protobuf). The measured 16.2 MB uses `tract-onnx`, an NNEF-only runtime may be smaller (not measured).
- BlazeFace (MediaPipe short-range) detects faces with 6 keypoints but is trained for faces larger than 20 percent of the image (selfies), so it misses small faces. Not a candidate for group photos.
- The Lambda uses the OS-only runtime `provided.al2023` (arm64 supported, deprecation 2029-06-30) with the Rust runtime interface client. No Bun and no Node.

## Delivery surfaces (one Lambda, three ways to call it)

1. **Typed SDK that invokes the Lambda directly** (like the auth SDK invokes its Lambda): `analyzeImage({ identifier | key | presignedUrl })` returns the JSON above. IAM protects it. This is what a user's `onUpload` handler calls.
2. **Function URL with `AWS_IAM`**: for HTTP callers inside the account. Consumer persists the result.
3. **Function URL behind CloudFront, cacheable**: a separate behavior (for example `/analysis/*`, not the optimizer Lambda) with the same path as the original. The response is `application/json` with a long `Cache-Control`. Detection is derived only from the original, so the result for a path never changes, and CloudFront serves every later request from its cache. Same idea as the existing placeholder URL, but a different origin. Protection of this origin follows `@beesolve/lambda-function-url-protection` (ADR-006 of the optimizer).

Input is an S3 key in a configured bucket (the Lambda reads the object), or a presigned URL where the image is not in S3. SSRF rules apply to the URL variant: only HTTPS, no private address ranges, size limits.

## onUpload integration

- `@beesolve/file-storage` already emits an EventBridge `Object Created` event and parses it with `parseUploadedEvent`. The consumer wires an EventBridge target that calls the detector, then stores the result.
- Sample (in `packages/samples`): persist the result under the `identifier` (the file id) in DynamoDB, read it when building URLs with `generateUrl` (`focalPoint` position). Persistence stays the consumer's responsibility, the package does not own a table.
- Latency does not matter for onUpload. Peak RSS was 56 MB in the container, so memory is chosen for CPU speed, not for space (at 1,769 MB a Lambda function has one vCPU).
- With the scanner enabled, onUpload must wait for the clean state (see `.kiro/plans/file-storage-malware-scan.md`), so detection runs on the promoted object, not on a quarantined one.

## Open questions

- Package name and whether the CDK construct lives in the same package (`./cdk`), as in the other packages.
- Licence outcome for the YOLO weights, which decides bring-your-own (default) versus a bundled permissive model.
- Does the cached CloudFront surface need protection (private files), and if so signed URLs with the same key group as file-storage.
- Whether the Rekognition provider needs its own IAM policy helper in the construct.

## Execution Instructions

Same rules as `.kiro/plans/file-storage.md`. A Rust crate follows the build approach of `packages/image-optimizer/native` (Dockerfile on `amazonlinux:2023`, arm64, a pinned toolchain, a `Cargo.lock`). Deployed spikes need the user's approval first (throwaway stack, destroyed afterwards).

## Tasks

### Task 1: Spike and measurements (needs approval before deploying)

- [x] Binary size, model sizes, load, optimize and inference time and peak RSS in an AL2023 arm64 container (see Measurements)
- [ ] Search for permissively licensed face and object models that run on `tract`, measure them with the same probe
- [ ] Deploy the probe as a `provided.al2023` arm64 Lambda (needs approval), measure cold start and per-image time including decode and letterbox at 1,024, 2,048 and 3,008 MB
- [ ] Detection quality on sample photos (portraits, groups, landscapes, products), Rekognition versus YOLO
- [ ] Check which COCO classes are useful for a focal point and whether `focalPoint` from faces and objects looks right
- [ ] Write ADR-001 (motivation) and ADR-002 (providers and the measured findings)

**Acceptance criteria:** Lambda measurements replace the extrapolated 0.7 s and the assumed 1 s in the cost table, a licence decision is recorded.

---

### Task 2: Package scaffold, output schema, focal point rule

- [ ] Package, README banner, DOCS.md, motivation ADR
- [ ] Valibot schema of the output, the `focalPoint` rule with tests

---

### Task 3: Providers

- [ ] Rust Lambda with the YOLO provider(s) selected by configuration
- [ ] Rekognition provider (TypeScript or Rust, decide after Task 1)
- [ ] Provider routing per request or per deployment

---

### Task 4: SDK, Function URL and CloudFront surfaces

- [ ] Typed SDK that invokes the Lambda
- [ ] CDK construct: Lambda, optional IAM Function URL, optional CloudFront behavior with caching
- [ ] Tests, documentation

---

### Task 5: Sample

- [ ] onUpload handler that stores the result in DynamoDB under the file id, URLs built with the stored focal point (needs approval before deploying)

## Future Work (out of scope)

- Segmentation or saliency models for non-face, non-COCO subjects.
- Automatic cropping suggestions (best crop for a target aspect ratio) derived from the detections.

## References

- https://docs.aws.amazon.com/rekognition/latest/APIReference/API_DetectFaces.html
- https://docs.aws.amazon.com/rekognition/latest/dg/labels-detect-labels-image.html
- https://docs.aws.amazon.com/rekognition/latest/dg/limits.html
- https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html
- https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html
- AWS Price List API, `AmazonRekognition` and `AWSLambda`, eu-central-1
- https://github.com/sonos/tract and its `examples/face_detection_yolov8onnx_example`
- https://github.com/ultralytics/ultralytics (licence section)
- https://huggingface.co/arnabdhar/YOLOv8-Face-Detection
- https://github.com/derronqi/yolov8-face
- https://github.com/atomashpolskiy/rustface
