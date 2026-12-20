# fileStorage sample

Deploys `@beesolve/file-storage` behind `@beesolve/auth-service` with a small upload page.

- One CloudFront distribution serves the page, `/api/*`, `/auth/*`, `/public/*` and `/private/*`, so the browser talks to a single origin.
- The page signs in with an email address and a code, uploads a file straight to S3 with `uploadFile` (below 16 MiB) or `uploadFileMultipart` (16 MiB and above) from `@beesolve/file-storage/client`, and shows a gallery. Images are shown through the image optimizer as a 200 px thumbnail with a 1200 px variant behind the "Open" link, other files are plain links, and every file has a "Download" button (S3 presigned GET with `Content-Disposition: attachment`). Private files use CloudFront signed URLs and show how long the signature is still valid.
- After a browser upload the page polls `GET /api/files/{identifier}/status` and shows "uploaded and confirmed" once the upload notification (EventBridge `Object Created` through `storage.onUploaded`, parsed with `parseUploadedEvent`) reached the consumer Lambda. For images the consumer also calls `readImageDimensions` (ranged `GetObject`, so it has `s3:GetObject` on the bucket) and stores `width` and `height` on the ownership item. The gallery shows a centre crop of every image next to the thumbnail.

## Malware scan (optional)

Set `SAMPLES_FILE_STORAGE_MALWARE_SCAN=true` (see `mise.toml.example`) and deploy with `bun run deploy:fileStorage:malwareScan` to enable the scanner. The CI integration workflow does not set it, so the default stack is unchanged.

- The stack passes `malwareScan` to `FileStorage` (`onThreat` is the `Threat` Lambda, rejected files expire after one day) and the API Lambda gets `MALWARE_SCAN=true`, so `createUpload` and the multipart calls sign `quarantine/{access}/{identifier}`.
- `GET /api/files/{identifier}/scan` returns `{ scan }` from `storage.status` (`clean`, `pending`, `rejected` or `unknown`).
- The `Threat` Lambda (`threat.ts`) reads the GuardDuty scan result event and sets the `status` of the ownership item to `rejected`. The upload notification (`consumer.ts`) runs only on the promoted file, so a clean file becomes `uploaded` after the scan and an infected one never does.
- `eicar.ts` builds the EICAR antivirus test file. `bun run verify:fileStorage:malwareScan <url> [dev codes table]` (`verifyMalwareScan.ts`) signs in, uploads a clean public file, a clean private file and the EICAR file, waits for `clean` and `rejected`, checks that the clean file is served and the infected one is not, and prints the seconds from the end of the PUT until the result was visible (the table of measured latencies of the plan comes from this).

Deployed and verified in `shared-dev` on 2026-12-04. `deploy:fileStorage:malwareScan` runs `app.ts`, which builds every sample stack and needs all their env vars, so a single-stack deploy can use `integ:fileStorage:cdkDeploy` with `SAMPLES_FILE_STORAGE_MALWARE_SCAN=true`. First deployment needs the GuardDuty permissions of the deploying role (`guardduty:CreateMalwareProtectionPlan`, `iam:PassRole` for the plan role).

## Why the API sits behind the auth gateway

The SDK signs uploads with the credentials of the Lambda that calls it, and the package ships no upload endpoint. An open upload API lets anyone store files in the bucket, so every route here is behind the session authorizer (`auth.addAuthorizedEndpoint`).

Ownership is the consumer's job. The `Files` table (`pk = identifier`) holds `userId`, `access`, `filename`, `contentType`, `size`, `status` and, for images, `width` and `height` (size after EXIF orientation). `POST /api/uploads` creates the item with `attribute_not_exists(pk)`, every other route loads the item and answers 404 when `userId` differs, so one user cannot sign URLs for another user's private files.

## Routes

| Route                                     | Purpose                                                                                                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/uploads`                       | `createUpload` or `createMultipartUpload` (16 MiB threshold). Optional `partSizeBytes`, `initialParts`                                                                                                             |
| `POST /api/uploads/{identifier}/parts`    | `signUploadParts` for the stored multipart upload                                                                                                                                                                  |
| `POST /api/uploads/{identifier}/complete` | `completeMultipartUpload`                                                                                                                                                                                          |
| `GET /api/files`                          | Own files                                                                                                                                                                                                          |
| `GET /api/files/{identifier}?w=&crop=`    | `publicUrl` or `signPrivateUrl` (exact-URL policy, `expiresInSeconds` up to 3600, default 300). `crop=x,y,width,height` cuts a `rect` out of the image after the `w` resize, the stored size is passed as `source` |
| `GET /api/files/{identifier}/download`    | `signDownloadUrl`                                                                                                                                                                                                  |
| `GET /api/files/{identifier}/status`      | `pending` until the upload notification arrived, then `uploaded` (`rejected` with the scanner)                                                                                                                     |
| `GET /api/files/{identifier}/scan`        | `storage.status`: `clean`, `pending`, `rejected` or `unknown` (any value works without the scanner, `clean` or `unknown`)                                                                                          |

The Lambda loads the CloudFront private key from the generated Secrets Manager secret once per cold start.

## Deploy

The bucket CORS and the Lambda `BASE_URL` need the CloudFront URL, which does not exist before the first deploy (the distribution cannot be referenced without a circular dependency). Follow the first-deployment steps:

1. Set `SAMPLES_FILE_STORAGE_FRONTEND_URI` in `mise.toml` to a placeholder such as `https://placeholder.example.com`.
2. `mise exec -- bun run deploy:fileStorage`, then read the `Url` output.
3. Put that URL into `SAMPLES_FILE_STORAGE_FRONTEND_URI` and deploy again.

The stack uses the generated key pair, `RemovalPolicy.DESTROY` for the bucket and `multiPageApplication` with `customErrorPage: false` for the site. The default single page application mode answers every 404 of every behavior with `index.html` and status 200, which hides the API's 404 answers and missing images.

The auth gateway adds an `edge-lambda-stack-*` stack in us-east-1 with a Lambda@Edge function. Deleting it always fails with "replicated function" while CloudFront still holds the replicas, which takes hours after the distribution is gone. That is expected and needs no retry by hand. Only when the leftover stack blocks a new deploy of the sample, delete it first. The replicas also write a log group `/aws/lambda/us-east-1.edge-lambda-stack-...` in the regions that served requests, delete those from time to time.

The CloudFront distribution limits (10 public keys and 10 key groups per account) apply, so destroy test stacks with `bun run integ:fileStorage:destroy`.

## CI

`.github/workflows/file-storage-integration.yml` runs on pull requests that touch `packages/file-storage`, `packages/image-optimizer`, `packages/service-auth`, this sample, or the workflow files, and on `workflow_dispatch` (`gh workflow run file-storage-integration.yml --ref main`). It reuses `image-optimizer-native.yml` for `native.node` and has one job, `integration`, in the dedicated account `packages-integ` (782560728684, `eu-central-1`, shared with the image optimizer integration):

1. `bun run build` and `bun run integ:fileStorage:build`.
2. First deploy of `FileStorageInteg<run id>` with `SAMPLES_FILE_STORAGE_FRONTEND_URI=https://placeholder.example.com`, read `Url` from `file-storage-outputs.json`, second deploy with the real URL (the chicken-and-egg from the first deployment steps above).
3. `verify:fileStorage` (24 checks) and `verify:fileStorage:browser` (Chrome from the runner image, `BUN_CHROME_PATH=/usr/bin/google-chrome`, the AppArmor user namespace restriction of Ubuntu 24.04 is lifted first).
4. Destroy with `if: always()`, then `.github/scripts/file-storage-destroy-check.sh`. It fails the job when a stack of the run is left in `eu-central-1`, or when a stack in `us-east-1` is in `DELETE_FAILED` for a reason other than CloudFront still holding Lambda@Edge replicas. The replica case is only logged.

The auth gateway creates an `edge-lambda-stack-*` stack in `us-east-1`, so the account must be bootstrapped there too. That stack ends in `DELETE_FAILED` after every run while CloudFront still holds the replicas, `.github/workflows/integration-cleanup.yml` (daily and `workflow_dispatch`, role `integ-cleanup`, only from `main`) issues the delete for those stacks again (it does nothing while the replicas exist) and removes `FileStorageInteg*` and `ImageOptimizerInteg*` stacks older than a day, their log groups (including the `us-east-1.edge-lambda-stack-*` replica groups in every region), leaked CloudFront key groups of those stacks and any public key older than a day. A failed stack create can leak a public key because the key pair custom resource never reports its physical id. CloudFront refuses to delete keys that are still in use.

Locally the `integ:fileStorage:*` scripts use the default credentials, so run them with `AWS_PROFILE=packages-integ` (or exported credentials) and `FILE_STORAGE_STACK_NAME=FileStorageIntegLocal`. Do not run them through `mise`, its `mise.toml` sets `AWS_ACCOUNT` of another account.

### One-time AWS setup

Done on 2026-12-04, after the OIDC provider and the `eu-central-1` bootstrap of the image optimizer setup:

```sh
export AWS_PROFILE=packages-integ
cdk bootstrap aws://782560728684/us-east-1

cat > trust.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::782560728684:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
        "StringLike": {
          "token.actions.githubusercontent.com:sub": [
            "repo:BeeSolve/packages:pull_request",
            "repo:BeeSolve/packages:ref:refs/heads/*"
          ]
        }
      }
    }
  ]
}
EOF
cat > policy.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "CdkBootstrapRoles",
      "Effect": "Allow",
      "Action": "sts:AssumeRole",
      "Resource": [
        "arn:aws:iam::782560728684:role/cdk-*-deploy-role-782560728684-eu-central-1",
        "arn:aws:iam::782560728684:role/cdk-*-file-publishing-role-782560728684-eu-central-1",
        "arn:aws:iam::782560728684:role/cdk-*-lookup-role-782560728684-eu-central-1",
        "arn:aws:iam::782560728684:role/cdk-*-deploy-role-782560728684-us-east-1",
        "arn:aws:iam::782560728684:role/cdk-*-file-publishing-role-782560728684-us-east-1",
        "arn:aws:iam::782560728684:role/cdk-*-lookup-role-782560728684-us-east-1"
      ]
    },
    {
      "Sid": "CallerIdentity",
      "Effect": "Allow",
      "Action": "sts:GetCallerIdentity",
      "Resource": "*"
    },
    {
      "Sid": "CdkBootstrapVersion",
      "Effect": "Allow",
      "Action": "ssm:GetParameter",
      "Resource": [
        "arn:aws:ssm:eu-central-1:782560728684:parameter/cdk-bootstrap/*/version",
        "arn:aws:ssm:us-east-1:782560728684:parameter/cdk-bootstrap/*/version"
      ]
    },
    {
      "Sid": "VerifyReadsSignInCodes",
      "Effect": "Allow",
      "Action": "dynamodb:GetItem",
      "Resource": "arn:aws:dynamodb:eu-central-1:782560728684:table/FileStorageInteg*"
    },
    {
      "Sid": "DestroyCheckListStacks",
      "Effect": "Allow",
      "Action": "cloudformation:ListStacks",
      "Resource": "*"
    },
    {
      "Sid": "FailureLogsReadStack",
      "Effect": "Allow",
      "Action": [
        "cloudformation:ListStackResources",
        "lambda:GetFunctionConfiguration",
        "logs:FilterLogEvents"
      ],
      "Resource": [
        "arn:aws:cloudformation:eu-central-1:782560728684:stack/FileStorageInteg*/*",
        "arn:aws:lambda:eu-central-1:782560728684:function:FileStorageInteg*",
        "arn:aws:logs:eu-central-1:782560728684:log-group:*FileStorageInteg*"
      ]
    }
  ]
}
EOF
aws iam create-role --role-name file-storage-integ --assume-role-policy-document file://trust.json --max-session-duration 7200
aws iam put-role-policy --role-name file-storage-integ --policy-name IntegPolicy --policy-document file://policy.json
gh secret set AWS_FILE_STORAGE_INTEG_ROLE_ARN --body arn:aws:iam::782560728684:role/file-storage-integ

cat > cleanup-trust.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::782560728684:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com"
        },
        "StringLike": {
          "token.actions.githubusercontent.com:sub": "repo:BeeSolve/packages:ref:refs/heads/main"
        }
      }
    }
  ]
}
EOF
cat > cleanup-policy.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListStacks",
      "Effect": "Allow",
      "Action": "cloudformation:ListStacks",
      "Resource": "*"
    },
    {
      "Sid": "DeleteIntegrationStacks",
      "Effect": "Allow",
      "Action": [
        "cloudformation:DescribeStacks",
        "cloudformation:DeleteStack"
      ],
      "Resource": [
        "arn:aws:cloudformation:eu-central-1:782560728684:stack/FileStorageInteg*/*",
        "arn:aws:cloudformation:eu-central-1:782560728684:stack/ImageOptimizerInteg*/*",
        "arn:aws:cloudformation:us-east-1:782560728684:stack/edge-lambda-stack-*/*"
      ]
    },
    {
      "Sid": "ListRegions",
      "Effect": "Allow",
      "Action": "ec2:DescribeRegions",
      "Resource": "*"
    },
    {
      "Sid": "ListLogGroups",
      "Effect": "Allow",
      "Action": "logs:DescribeLogGroups",
      "Resource": "*"
    },
    {
      "Sid": "DeleteIntegrationLogGroups",
      "Effect": "Allow",
      "Action": "logs:DeleteLogGroup",
      "Resource": [
        "arn:aws:logs:*:782560728684:log-group:/aws/lambda/FileStorageInteg*",
        "arn:aws:logs:*:782560728684:log-group:/aws/lambda/ImageOptimizerInteg*",
        "arn:aws:logs:*:782560728684:log-group:/aws/lambda/us-east-1.edge-lambda-stack-*",
        "arn:aws:logs:*:782560728684:log-group:FileStorageInteg*",
        "arn:aws:logs:*:782560728684:log-group:ImageOptimizerInteg*"
      ]
    },
    {
      "Sid": "CloudFrontKeys",
      "Effect": "Allow",
      "Action": [
        "cloudfront:ListKeyGroups",
        "cloudfront:GetKeyGroup",
        "cloudfront:DeleteKeyGroup",
        "cloudfront:ListPublicKeys",
        "cloudfront:GetPublicKey",
        "cloudfront:DeletePublicKey"
      ],
      "Resource": "*"
    }
  ]
}
EOF
aws iam create-role --role-name integ-cleanup --assume-role-policy-document file://cleanup-trust.json
aws iam put-role-policy --role-name integ-cleanup --policy-name CleanupPolicy --policy-document file://cleanup-policy.json
gh secret set AWS_INTEG_CLEANUP_ROLE_ARN --body arn:aws:iam::782560728684:role/integ-cleanup
```

- `file-storage-integ` can assume the CDK deploy, file publishing and lookup roles in both regions, read the bootstrap version in both regions, read sign-in codes with `dynamodb:GetItem` on tables of `FileStorageInteg*` stacks (`verify.ts` and `browserCheck.ts`), list stacks for the destroy check, and read the stack's Lambda functions and log groups for the "Lambda logs after a failure" step (added on 2026-12-20). The verify scripts use no S3 or CloudFormation permissions of their own, uploads use presigned URLs.
- `integ-cleanup` can list and delete only `FileStorageInteg*`, `ImageOptimizerInteg*` and `edge-lambda-stack-*` stacks, delete log groups with those names, and delete CloudFront key groups and public keys (IAM cannot scope those by name, the script filters by name and age). Its trust allows only `refs/heads/main`.
- Lambda concurrency: a new account has a limit of 10 concurrent executions, but `SqsHandler` of the auth gateway reserves 2, and Lambda requires 10 to stay unreserved. The first deploy fails with "decreases account's UnreservedConcurrentExecution below its minimum value of [10]". A quota increase to 1000 was requested on 2026-12-04 (Service Quotas `L-B99A9384`, support case opened, AWS confirmed by email that the request is under review). The workflow cannot pass before it is granted.
- CloudFront quotas of the account: 10 public keys and 10 key groups, each run uses one of each.

## Sign-in

The auth service generates a random one-time code and delivers it as an `EmailCodeAuth` event. This sample sends no email: the `AuthCodes` Lambda writes the code to the `DevCodes` table (output `DevCodesTableName`) and logs it. Read it there after requesting the code.

## Verification

| File              | Purpose                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `app.ts`          | CDK app with only this stack (`FILE_STORAGE_STACK_NAME` sets the stack name)                                                    |
| `verify.ts`       | Checks against a deployed stack: `bun run verify:fileStorage <url> [dev codes table]`, needs AWS credentials to read `DevCodes` |
| `browserCheck.ts` | Drives the page in Chrome with `Bun.WebView`: signs in, uploads a small file and a 17 MiB file, `verify:fileStorage:browser`    |

`verify.ts` covers: the stored size of uploaded JPEGs (also one with EXIF orientation 6, stored as 600x800), `rect` chains after `?w=` returning the cropped size through CloudFront (public, signed private and on the rotated JPEG), an API call without a cookie is rejected, a public image mutated to WebP, a private URL without signature (403), with a valid signature (200), tampered, with a changed mutation and expired (403), a PDF served inline, an HTML file served as an attachment with `nosniff`, an upload with a wrong `Content-Type` rejected by S3, a second user getting 404 for the first user's file, a 20 MiB multipart upload (5 MiB parts, one initial part, the rest through `signUploadParts`) downloaded with identical content, and the status of every uploaded file becoming `uploaded` while a never performed upload stays `pending`.

`browserCheck.ts` also uploads a PNG drawn in the browser and waits for the cropped variant in the gallery (200x150 of an 800x600 original). It confirms in a real browser that the CORS configuration of the bucket works from the CloudFront origin and that the `ETag` of a part is readable.
