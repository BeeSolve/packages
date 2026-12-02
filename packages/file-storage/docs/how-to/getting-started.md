# How to: Get Started With File Storage

## Prerequisites

- An AWS CDK app and a backend that authenticates your users. The package has no HTTP endpoint, your backend calls the SDK.
- The origin of your frontend, for the bucket CORS rule.

## Steps

### 1. Install

```sh
bun add @beesolve/file-storage @beesolve/image-optimizer
```

`npm install` works as well. In the backend the SDK needs `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` and `@aws-sdk/cloudfront-signer`.

### 2. Deploy the construct

`FileStorage` needs a distribution from `createImageOptimizerDistribution`. That distribution requires a bucket for its default behavior, which only answers 404, so any bucket works.

```ts
import { FileStorage } from "@beesolve/file-storage/cdk";
import { createImageOptimizerDistribution } from "@beesolve/image-optimizer/cdk";
import { CfnOutput } from "aws-cdk-lib";
import { Bucket } from "aws-cdk-lib/aws-s3";

const distribution = createImageOptimizerDistribution({
  scope: this,
  id: "Distribution",
  bucket: new Bucket(this, "DefaultOrigin"),
});

const storage = new FileStorage(this, "Files", {
  distribution,
  allowedOrigins: ["https://app.example.com"],
});

storage.bucket.grantReadWrite(backendFunction);
storage.privateKeySecret?.grantRead(backendFunction);
backendFunction.addEnvironment("BUCKET_NAME", storage.bucket.bucketName);
backendFunction.addEnvironment("DISTRIBUTION_DOMAIN", distribution.distributionDomainName);
backendFunction.addEnvironment("KEY_PAIR_ID", storage.keyPairId);
backendFunction.addEnvironment("PRIVATE_KEY_SECRET_ARN", storage.privateKeySecret?.secretArn ?? "");
```

`bucket.grantReadWrite` lets the backend sign uploads and downloads. The bucket is retained when the stack is deleted, set `removalPolicy: RemovalPolicy.DESTROY` for throwaway stacks.

Without `publicKeys`, a key pair is generated at deploy time and the private key lands in `storage.privateKeySecret`. To bring your own, pass `publicKeys: [PublicKey.fromPublicKeyId(...)]` and keep the private key yourself.

### 3. Create the SDK in the backend

Load the private key once, outside the request handler. It is only needed for private files.

```ts
import { S3Client } from "@aws-sdk/client-s3";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { createFileStorage } from "@beesolve/file-storage";

const secrets = new SecretsManagerClient();
const secret = await secrets.send(
  new GetSecretValueCommand({ SecretId: process.env.PRIVATE_KEY_SECRET_ARN }),
);

export const files = createFileStorage({
  s3: new S3Client(),
  bucketName: process.env.BUCKET_NAME,
  baseUrl: `https://${process.env.DISTRIBUTION_DOMAIN}`,
  cloudFront: { keyPairId: process.env.KEY_PAIR_ID, privateKey: secret.SecretString },
});
```

`prefixes` must match `publicPrefix` and `privatePrefix` of the construct when you changed them.

### 4. Create an upload

```ts
const { identifier, uploadRequest } = await files.createUpload({
  filename: "avatar.png",
  contentType: "image/png",
  size: 48_213,
  access: "public",
});
```

Save `identifier` (and `access`) with your record and return `uploadRequest` to the browser. `uploadRequest` is `{ url, httpMethod: "PUT", headers }`. Passing `size` signs `Content-Length`, so S3 rejects a body of another size. The default URL lifetime assumes a transfer speed of 1 MiB/s for the given size (at least 60 s) and is 3600 s without `size`. The upload must finish before it expires, pass `expiresInSeconds` for slow connections.

### 5. Upload from the browser

```ts
import { uploadFile } from "@beesolve/file-storage/client";

await uploadFile({
  file,
  uploadRequest,
  onProgress: ({ loaded, total }) => console.log(loaded / total),
});
```

`uploadFile` sends exactly `uploadRequest.headers`. It uses `XMLHttpRequest` when `onProgress` is set and `fetch` otherwise. Pass `signal` to cancel. A failed upload throws an `Error` with the HTTP status.

### 6. Show the file

```ts
const url = files.publicUrl({
  identifier,
  mutations: [{ type: "fitBox", width: 200, height: 200, enlarge: false }],
});
```

Mutations come from `@beesolve/image-optimizer` and work for `jpg`, `jpeg`, `png` and `webp`. Call `publicUrl({ identifier })` for any other file.

## Common Pitfalls

- **CORS error in the browser**: the page origin is not in `allowedOrigins`. Include scheme and port, for example `http://localhost:5173`.
- **403 `SignatureDoesNotMatch` on upload**: the uploader changed `Content-Type`, `Content-Disposition` or the body size. Send `uploadRequest.headers` untouched and the file you announced in `size`.
- **403 `Request has expired`**: the transfer outlasted the URL. Raise `expiresInSeconds`.
- **Upload stops working after about an hour in a Lambda or with SSO credentials**: a presigned URL is valid until the earlier of its expiry and the expiry of the credentials that signed it.
- **Content type is not allowed**: `allowedContentTypes` is set and does not match. Parameters such as `; charset=utf-8` are stripped before matching.
- **A file downloads instead of showing**: its content type is not in `inlineContentTypes`. This is intentional for SVG and HTML.

## See Also

- [Private Files](./private-files.md)
- [Large Files](./large-files.md)
- [Upload Notifications](./upload-notifications.md)
