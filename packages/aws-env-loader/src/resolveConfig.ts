import type {
  ListStackResourcesCommandOutput,
  StackResourceSummary,
} from "@aws-sdk/client-cloudformation";
import { CloudFormationClient, ListStackResourcesCommand } from "@aws-sdk/client-cloudformation";
import type { DescribeEndpointCommandOutput } from "@aws-sdk/client-iot";
import { DescribeEndpointCommand, IoTClient } from "@aws-sdk/client-iot";
import type { GetCallerIdentityCommandOutput } from "@aws-sdk/client-sts";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { fromIni } from "@aws-sdk/credential-providers";

import type {
  ResolverConfig,
  ResourceReference,
  ResourceTransform,
  TemplateMapping,
  ResourceMapping,
} from "../index.ts";
import { stripCdkHash, toStackNames } from "./emit.ts";

export interface CloudFormationLike {
  send(command: ListStackResourcesCommand): Promise<ListStackResourcesCommandOutput>;
}

export interface StsLike {
  send(command: GetCallerIdentityCommand): Promise<GetCallerIdentityCommandOutput>;
}

export interface IotLike {
  send(command: DescribeEndpointCommand): Promise<DescribeEndpointCommandOutput>;
}

export async function resolveStackResources(props: {
  readonly config: ResolverConfig;
  readonly resources: ReadonlyArray<ResourceMapping | TemplateMapping>;
  readonly cfnClient?: CloudFormationLike;
  readonly stsClient?: StsLike;
  readonly iotClient?: IotLike;
}): Promise<Record<string, string>> {
  const { config, resources } = props;

  if (resources.length === 0) {
    return {};
  }

  const cfnClient = props.cfnClient ?? buildCloudFormationClient(config);
  const stacks = await Promise.all(
    toStackNames(config.stackName).map(async (stackName) => ({
      stackName,
      stackResources: await listStackResources({ cfnClient, stackName }),
    })),
  );

  const resolveAccountId = makeAccountIdResolver({
    config,
    stsClient: props.stsClient,
  });
  const resolveIotEndpoint = makeIotEndpointResolver({ config, iotClient: props.iotClient });

  const resolved: Record<string, string> = {};
  for (const mapping of resources) {
    if ("parts" in mapping) {
      const values = await Promise.all(
        mapping.parts.map(async (part) =>
          typeof part === "string"
            ? part
            : resolveReference({
                envVar: mapping.envVar,
                reference: part,
                stacks,
                config,
                resolveAccountId,
                resolveIotEndpoint,
              }),
        ),
      );
      resolved[mapping.envVar] = values.join("");
      continue;
    }
    resolved[mapping.envVar] = await resolveReference({
      envVar: mapping.envVar,
      reference: mapping,
      stacks,
      config,
      resolveAccountId,
      resolveIotEndpoint,
    });
  }

  return resolved;
}

async function resolveReference(props: {
  readonly envVar: string;
  readonly reference: ResourceReference;
  readonly stacks: ReadonlyArray<{
    readonly stackName: string;
    readonly stackResources: ReadonlyArray<StackResourceSummary>;
  }>;
  readonly config: ResolverConfig;
  readonly resolveAccountId: () => Promise<string>;
  readonly resolveIotEndpoint: () => Promise<string>;
}): Promise<string> {
  const { envVar, reference, stacks, config, resolveAccountId, resolveIotEndpoint } = props;
  if (isIotDataEndpoint(reference.transform)) {
    return resolveIotEndpoint();
  }

  const searched = stacks.filter(
    (stack) => reference.stackName == null || stack.stackName === reference.stackName,
  );
  const matched = findMatchingResource({
    stackResources: searched.flatMap((stack) => stack.stackResources),
    mapping: reference,
  });
  if (matched == null) {
    throw new Error(
      describeNoMatch({
        envVar,
        stackNames: searched.map((stack) => stack.stackName),
        mapping: reference,
      }),
    );
  }

  const physicalId = matched.PhysicalResourceId;
  if (physicalId == null) {
    throw new Error(
      `CloudFormation resource matched env var "${envVar}" (logicalIdPrefix "${reference.logicalIdPrefix}") but has no PhysicalResourceId.`,
    );
  }

  return applyTransform({
    transform: reference.transform,
    physicalId,
    region: config.region,
    resolveAccountId,
  });
}

async function listStackResources(props: {
  readonly cfnClient: CloudFormationLike;
  readonly stackName: string;
}): Promise<ReadonlyArray<StackResourceSummary>> {
  const summaries: Array<StackResourceSummary> = [];
  let nextToken: string | undefined;
  do {
    const response = await props.cfnClient.send(
      new ListStackResourcesCommand({ StackName: props.stackName, NextToken: nextToken }),
    );
    summaries.push(...(response.StackResourceSummaries ?? []));
    nextToken = response.NextToken;
  } while (nextToken != null);
  return summaries;
}

function buildCloudFormationClient(
  config: Pick<ResolverConfig, "profile" | "region">,
): CloudFormationClient {
  return new CloudFormationClient({
    region: config.region,
    credentials: config.profile ? fromIni({ profile: config.profile }) : undefined,
  });
}

function buildIotClient(config: Pick<ResolverConfig, "profile" | "region">): IoTClient {
  return new IoTClient({
    region: config.region,
    credentials: config.profile ? fromIni({ profile: config.profile }) : undefined,
  });
}

function buildStsClient(config: Pick<ResolverConfig, "profile" | "region">): STSClient {
  return new STSClient({
    region: config.region,
    credentials: config.profile ? fromIni({ profile: config.profile }) : undefined,
  });
}

function makeAccountIdResolver(props: {
  readonly config: ResolverConfig;
  readonly stsClient?: StsLike;
}): () => Promise<string> {
  const { config } = props;
  if (config.accountId != null) {
    const accountId = config.accountId;
    return () => Promise.resolve(accountId);
  }

  let pending: Promise<string> | undefined;
  return () => {
    if (pending == null) {
      const stsClient = props.stsClient ?? buildStsClient(config);
      pending = fetchAccountId(stsClient);
    }
    return pending;
  };
}

function makeIotEndpointResolver(props: {
  readonly config: ResolverConfig;
  readonly iotClient?: IotLike;
}): () => Promise<string> {
  let pending: Promise<string> | undefined;
  return () => {
    if (pending == null) {
      const iotClient = props.iotClient ?? buildIotClient(props.config);
      pending = fetchIotDataEndpoint(iotClient);
    }
    return pending;
  };
}

async function fetchIotDataEndpoint(iotClient: IotLike): Promise<string> {
  const response = await iotClient.send(
    new DescribeEndpointCommand({ endpointType: "iot:Data-ATS" }),
  );
  if (response.endpointAddress == null) {
    throw new Error("IoT DescribeEndpoint returned no endpointAddress for iot:Data-ATS.");
  }
  return response.endpointAddress;
}

async function fetchAccountId(stsClient: StsLike): Promise<string> {
  const identity = await stsClient.send(new GetCallerIdentityCommand({}));
  if (identity.Account == null) {
    throw new Error("STS GetCallerIdentity returned no Account for ARN construction.");
  }
  return identity.Account;
}

/** The IoT data endpoint belongs to the account and region, so no stack resource is needed. */
function isIotDataEndpoint(transform: ResourceTransform | undefined): boolean {
  return (
    transform != null && typeof transform !== "function" && transform.kind === "iotDataEndpoint"
  );
}

async function applyTransform(props: {
  readonly transform: ResourceTransform | undefined;
  readonly physicalId: string;
  readonly region: string;
  readonly resolveAccountId: () => Promise<string>;
}): Promise<string> {
  const { transform, physicalId, region, resolveAccountId } = props;

  if (transform == null) {
    return physicalId;
  }

  const accountId = await resolveAccountId();

  if (typeof transform === "function") {
    return transform(physicalId, { region, accountId });
  }

  if (transform.kind === "lambdaArn") {
    return `arn:aws:lambda:${region}:${accountId}:function:${physicalId}`;
  }

  throw new Error(`Unknown transform tag: ${JSON.stringify(transform)}`);
}

function findMatchingResource(props: {
  readonly stackResources: ReadonlyArray<StackResourceSummary>;
  readonly mapping: ResourceReference;
}): StackResourceSummary | undefined {
  const { stackResources, mapping } = props;
  const candidates = stackResources.filter((resource) => {
    const logicalId = resource.LogicalResourceId;
    if (logicalId == null || !logicalId.startsWith(mapping.logicalIdPrefix)) {
      return false;
    }
    if (mapping.resourceType != null && resource.ResourceType !== mapping.resourceType) {
      return false;
    }
    return true;
  });
  // A construct's children share its logical-id prefix (`Dsql` and `DsqlAccessManifest1A2B3C4D`),
  // so the resource whose id is exactly the prefix plus an optional CDK hash wins over the order
  // CloudFormation happens to list them in.
  return (
    candidates.find(
      (resource) => stripCdkHash(resource.LogicalResourceId ?? "") === mapping.logicalIdPrefix,
    ) ?? candidates[0]
  );
}

function describeNoMatch(props: {
  readonly envVar: string;
  readonly stackNames: ReadonlyArray<string>;
  readonly mapping: ResourceReference;
}): string {
  const { envVar, stackNames, mapping } = props;
  const stackClause =
    stackNames.length === 1
      ? `stack "${stackNames[0]}"`
      : `stacks ${stackNames.map((name) => `"${name}"`).join(", ")}`;
  const typeClause = mapping.resourceType != null ? `, resourceType "${mapping.resourceType}"` : "";
  return `No CloudFormation resource in ${stackClause} matched env var "${envVar}" (logicalIdPrefix "${mapping.logicalIdPrefix}"${typeClause}).`;
}
