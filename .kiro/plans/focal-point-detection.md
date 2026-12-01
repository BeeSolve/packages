# Focal point and object detection service

## Status: Not started. Research done, nothing measured. Every size and time below is an estimate until Task 1 (spike) measures it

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
      "landmarks": { "leftEye": { "x": 0, "y": 0 }, "rightEye": {}, "nose": {}, "leftMouth": {}, "rightMouth": {} }
    }
  ],
  "objects": [
    { "label": "person", "box": { "x": 0.3, "y": 0.1, "width": 0.4, "height": 0.8 }, "confidence": 0.97 }
  ]
}
```

- Multiple faces and objects are returned, all above a confidence threshold. Yes, detectors return several boxes per image.
- `focalPoint` is computed, not detected: weighted centre of the faces (by area and confidence), falling back to the largest or most confident object, falling back to nothing (the field is omitted) so the caller can use `crop=entropy` or the image centre. The rule is documented and covered by tests.
- `landmarks` exist only for the YOLO face model, not for every provider.

## Providers (user can choose, routed by configuration)

| Provider                      | Where it runs                  | Returns                                                                       | Notes                                                                 |
| ----------------------------- | ------------------------------ | ----------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Rekognition                   | AWS API call                   | Faces with boxes, confidence, landmarks, labels with boxes for some labels    | Easiest, no model to ship. Per-image cost and 100 to 200 ms latency are unmeasured estimates |
| YOLOv8n-face (ONNX, in Lambda) | Rust binary with `tract`      | Face boxes, confidence, 5 landmarks                                           | Weights from derronqi/yolov8-face (the tract repo has an example)     |
| YOLOv8n general (ONNX, in Lambda) | Same binary, second model   | 80 COCO classes with boxes (person, animals, vehicles, many everyday objects) | Not salient-object detection, only the 80 classes                     |
| `rustface` (SeetaFace)        | Same binary, no ONNX           | Frontal face boxes with a score                                               | Optional tiny fallback, weak on profile and tilted faces. BSD-2-Clause |

Default provider: Rekognition if it is the easiest to ship first, with the in-Lambda models selectable per request or per deployment. The provider interface is internal and every provider maps into the output shape above.

## Research notes and what is NOT verified

- Verified from the docs: `tract` loads ONNX and NNEF, runs on ARM CPUs, is Apache-2.0 or MIT, has a `face_detection_yolov8onnx_example` using models converted from derronqi's repo, and recommends converting ONNX to NNEF at build time so the runtime ships only `tract-core` and `tract-nnef` (smaller runtime, no protobuf).
- Verified from the docs: BlazeFace (MediaPipe short-range) detects faces with 6 keypoints and is built for selfies, so it misses small faces. It is not a good choice for photos with many people.
- Verified from the docs: YOLOv8-face is derronqi's work (variants lite-t, lite-s, n, s, m with WIDER FACE scores, n is 94.6/92.3/79.6 easy/medium/hard).
- NOT verified: binary size of `tract` on aarch64 (earlier estimate of about 8 MB is a guess), model file sizes (about 6 MB for the n variants is a guess), cold start of 1 to 3 s, memory, per-image time, and whether the general COCO YOLOv8n runs on `tract` with all its operators. Task 1 measures all of these.
- Licences are a blocker to check: Ultralytics YOLOv8 is AGPL-3.0 (or an enterprise licence), and the derronqi face weights are derived from it. Rekognition and `rustface` do not have this problem. If AGPL is unacceptable for a published package, the in-Lambda YOLO provider ships as a documented bring-your-own-model option (the user supplies the ONNX file) instead of a bundled one. Task 1 decides this before any model is bundled. Alternatives to check: permissively licensed face detectors and YOLO-family models.
- The chosen YOLO models should be converted to NNEF at build time and loaded once per cold start. Optimizing the model on load is the expected cold start cost, which is acceptable because detection is not on a request path with a latency budget.

## Delivery surfaces (one Lambda, three ways to call it)

1. **Typed SDK that invokes the Lambda directly** (like the auth SDK invokes its Lambda): `analyzeImage({ identifier | key | presignedUrl })` returns the JSON above. IAM protects it. This is what a user's `onUpload` handler calls.
2. **Function URL with `AWS_IAM`**: for HTTP callers inside the account. Consumer persists the result.
3. **Function URL behind CloudFront, cacheable**: a separate behavior (for example `/analysis/*`, not the optimizer Lambda) with the same path as the original. The response is `application/json` with a long `Cache-Control`. Detection is derived only from the original, so the result for a path never changes, and CloudFront serves every later request from its cache. Same idea as the existing placeholder URL, but a different origin. Protection of this origin follows `@beesolve/lambda-function-url-protection` (ADR-006 of the optimizer).

Input is an S3 key in a configured bucket (the Lambda reads the object), or a presigned URL where the image is not in S3. SSRF rules apply to the URL variant: only HTTPS, no private address ranges, size limits.

## onUpload integration

- `@beesolve/file-storage` already emits an EventBridge `Object Created` event and parses it with `parseUploadedEvent`. The consumer wires an EventBridge target that calls the detector, then stores the result.
- Sample (in `packages/samples`): persist the result under the `identifier` (the file id) in DynamoDB, read it when building URLs with `generateUrl` (`focalPoint` position). Persistence stays the consumer's responsibility, the package does not own a table.
- Latency does not matter for onUpload. Memory and timeout are set high (to be sized in Task 1).
- With the scanner enabled, onUpload must wait for the clean state (see `.kiro/plans/file-storage-malware-scan.md`), so detection runs on the promoted object, not on a quarantined one.

## Open questions

- Package name and whether the CDK construct lives in the same package (`./cdk`), as in the other packages.
- Licence outcome for the YOLO weights (see above), which decides bundled versus bring-your-own.
- Does the cached CloudFront surface need protection (private files), and if so signed URLs with the same key group as file-storage.
- Whether the Rekognition provider needs its own IAM policy helper in the construct.

## Execution Instructions

Same rules as `.kiro/plans/file-storage.md`. A Rust crate follows the build approach of `packages/image-optimizer/native` (Dockerfile on `amazonlinux:2023`, arm64, a pinned toolchain, a `Cargo.lock`). Deployed spikes need the user's approval first (throwaway stack, destroyed afterwards).

## Tasks

### Task 1: Spike and measurements (needs approval before deploying)

- [ ] Resolve the licence question for the candidate YOLO weights and decide bundled versus bring-your-own
- [ ] Build one Rust binary with `tract`, load YOLOv8n-face and YOLOv8n general, run on sample photos (portraits, groups, landscapes, products)
- [ ] Record aarch64 binary size, model sizes, cold start, per-image time and peak memory at several Lambda memory sizes, and the detection quality on the samples
- [ ] Check which COCO classes are useful for a focal point and whether `focalPoint` from faces and objects looks right
- [ ] Write ADR-001 (motivation) and ADR-002 (providers and the measured findings)

**Acceptance criteria:** measured numbers replace every estimate in this plan.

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
