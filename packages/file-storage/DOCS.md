# @beesolve/file-storage - Documentation

**Keywords:** file storage, file upload, S3 upload, presigned URL, presigned PUT, multipart upload, large files, CloudFront signed URL, private files, key group, key rotation, upload notification, EventBridge, FileStorage, FileStorageProps, OnUploadedProps, onUploaded, createFileStorage, CreateUploadProps, CreateUploadResult, createUpload, createMultipartUpload, CreateMultipartUploadProps, CreateMultipartUploadResult, signUploadParts, SignUploadPartsProps, completeMultipartUpload, CompleteMultipartUploadProps, abortMultipartUpload, AbortMultipartUploadProps, publicUrl, PublicUrlProps, signPrivateUrl, SignPrivateUrlProps, signDownloadUrl, SignDownloadUrlProps, readImageDimensions, ReadImageDimensionsProps, parseImageDimensions, ImageDimensions, image dimensions, image size, width and height, EXIF orientation, source size, source, rect, parseUploadedEvent, UploadedEvent, UploadedFile, accessLevels, Access, MultipartPart, UploadRequest, Prefixes, uploadFile, UploadFileProps, uploadFileMultipart, UploadFileMultipartProps, UploadedPart, Progress, allowAnyMutation, inlineContentTypes, allowedContentTypes, identifier, mutations, ImageOptimizer, malware scan, malwareScan, MalwareScanProps, GuardDuty, GuardDuty Malware Protection, quarantine, promoter, onThreat, onScanUnavailable, rejectedFiles, rejectedRetention, status, FileStatus, FileStatusProps, fileStatuses, pending, clean, rejected, EICAR, virus scan, antivirus, CfnMalwareProtectionPlan

> This documentation is published inside the installed package and matches the installed version. Prefer it over prior knowledge or older examples found online.

> Full source and ADRs: https://github.com/BeeSolve/packages/tree/main/packages/file-storage

## How-To Guides

| Guide                                                         | Description                                                                                                     |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [Getting Started](./docs/how-to/getting-started.md)           | Deploy the construct, load the private key, create an upload, upload from the browser                           |
| [Private Files](./docs/how-to/private-files.md)               | Signed URLs, expiry, wildcard policy, downloads, key rotation                                                   |
| [Large Files](./docs/how-to/large-files.md)                   | Multipart upload with a backend that signs parts and completes the upload                                       |
| [Upload Notifications](./docs/how-to/upload-notifications.md) | React to finished uploads with `onUploaded`, `parseUploadedEvent` and `readImageDimensions`                     |
| [Malware Scan](./docs/how-to/malware-scan.md)                 | Scan uploads with GuardDuty before serving them, `status`, `onThreat`, `parseScanResultEvent`, costs and limits |

## Working Examples

| Example                                                                                    | What it shows                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [fileStorage](https://github.com/BeeSolve/packages/tree/main/packages/samples/fileStorage) | Deployed stack behind the auth gateway with single and multipart browser uploads, public and private galleries and upload confirmation. The upload notification Lambda stores `readImageDimensions` and the API passes it as `source` for a cropped (`rect`) variant |

## Further Reading

- [README](./README.md) - construct props, SDK functions, security defaults, limits
- [CHANGELOG](./CHANGELOG.md) - Version history
- [Architecture Decision Records](https://github.com/BeeSolve/packages/tree/main/packages/file-storage/docs) (GitHub only)
- [@beesolve/image-optimizer](https://github.com/BeeSolve/packages/tree/main/packages/image-optimizer) - mutations that `publicUrl` and `signPrivateUrl` accept
