import { App } from "aws-cdk-lib";

import { FileStorageStack } from "./stack.ts";

const account = process.env.AWS_ACCOUNT ?? process.env.CDK_DEFAULT_ACCOUNT;
const region = process.env.AWS_REGION ?? process.env.CDK_DEFAULT_REGION;
const stackName = process.env.FILE_STORAGE_STACK_NAME ?? "SamplesFileStorage";

if (account == null || region == null) {
  throw new Error("AWS_ACCOUNT and AWS_REGION (or the CDK defaults) must be set");
}

new FileStorageStack(new App(), stackName, { env: { account, region } });
