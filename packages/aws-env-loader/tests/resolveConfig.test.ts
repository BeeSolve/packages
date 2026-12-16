import { describe, expect, it } from "bun:test";

import type {
  ListStackResourcesCommand,
  ListStackResourcesCommandOutput,
  StackResourceSummary,
} from "@aws-sdk/client-cloudformation";
import type { DescribeEndpointCommand, DescribeEndpointCommandOutput } from "@aws-sdk/client-iot";
import type { GetCallerIdentityCommand, GetCallerIdentityCommandOutput } from "@aws-sdk/client-sts";

import type { ResolverConfig } from "../index.ts";
import type { CloudFormationLike, IotLike, StsLike } from "../src/resolveConfig.ts";
import { resolveStackResources } from "../src/resolveConfig.ts";

interface FakeCfn {
  readonly client: CloudFormationLike;
  readonly calls: Array<ListStackResourcesCommand>;
}

interface FakeSts {
  readonly client: StsLike;
  readonly calls: Array<GetCallerIdentityCommand>;
}

function stackResource(props: {
  readonly LogicalResourceId: string;
  readonly ResourceType: string;
  readonly PhysicalResourceId: string;
}): StackResourceSummary {
  return {
    ...props,
    LastUpdatedTimestamp: new Date(0),
    ResourceStatus: "CREATE_COMPLETE",
  };
}

function makeCfn(stackResources: ReadonlyArray<StackResourceSummary>): FakeCfn {
  const calls: Array<ListStackResourcesCommand> = [];
  const client: CloudFormationLike = {
    send(command) {
      calls.push(command);
      const output: ListStackResourcesCommandOutput = {
        StackResourceSummaries: [...stackResources],
        $metadata: {},
      };
      return Promise.resolve(output);
    },
  };
  return { client, calls };
}

function makeSts(account: string): FakeSts {
  const calls: Array<GetCallerIdentityCommand> = [];
  const client: StsLike = {
    send(command) {
      calls.push(command);
      const output: GetCallerIdentityCommandOutput = { Account: account, $metadata: {} };
      return Promise.resolve(output);
    },
  };
  return { client, calls };
}

const baseConfig: ResolverConfig = {
  region: "eu-central-1",
  stackName: "example-stack",
  staticEnv: {},
};

async function captureError(operation: () => Promise<unknown>): Promise<Error> {
  try {
    await operation();
  } catch (caught) {
    if (caught instanceof Error) {
      return caught;
    }
    throw caught;
  }
  throw new Error("expected the operation to throw");
}

describe("resolveStackResources happy path", () => {
  it("matches a resource by logical-id prefix and type, with no STS call", async () => {
    const cfn = makeCfn([
      stackResource({
        LogicalResourceId: "Data666C94C7",
        ResourceType: "AWS::DynamoDB::Table",
        PhysicalResourceId: "stg-Data666C94C7-XYZ",
      }),
    ]);
    const sts = makeSts("111122223333");

    const resolved = await resolveStackResources({
      config: baseConfig,
      resources: [
        {
          envVar: "DATA_TABLE_NAME",
          logicalIdPrefix: "Data",
          resourceType: "AWS::DynamoDB::Table",
        },
      ],
      cfnClient: cfn.client,
      stsClient: sts.client,
    });

    expect(resolved).toEqual({ DATA_TABLE_NAME: "stg-Data666C94C7-XYZ" });
    expect(cfn.calls).toHaveLength(1);
    expect(sts.calls).toHaveLength(0);
  });
});

describe("resolveStackResources pagination", () => {
  it("follows NextToken so resources beyond the first page are found", async () => {
    const firstPage = [
      stackResource({
        LogicalResourceId: "Other123",
        ResourceType: "AWS::S3::Bucket",
        PhysicalResourceId: "some-bucket",
      }),
    ];
    const secondPage = [
      stackResource({
        LogicalResourceId: "TasksMainHandlerInputQueueF083CC2C",
        ResourceType: "AWS::SQS::Queue",
        PhysicalResourceId: "https://sqs.eu-central-1.amazonaws.com/1/tasks",
      }),
    ];
    const tokens: Array<string | undefined> = [];
    const client: CloudFormationLike = {
      send: async (command) => {
        const token = command.input.NextToken;
        tokens.push(token);
        return token == null
          ? { $metadata: {}, StackResourceSummaries: firstPage, NextToken: "second" }
          : { $metadata: {}, StackResourceSummaries: secondPage };
      },
    };

    const resolved = await resolveStackResources({
      config: baseConfig,
      resources: [{ envVar: "TASKS_QUEUE_URL", logicalIdPrefix: "TasksMainHandlerInputQueue" }],
      cfnClient: client,
    });

    expect(resolved).toEqual({ TASKS_QUEUE_URL: "https://sqs.eu-central-1.amazonaws.com/1/tasks" });
    expect(tokens).toEqual([undefined, "second"]);
  });
});

describe("resolveStackResources missing resource", () => {
  it("throws naming both the env var and the logical-id prefix", async () => {
    const cfn = makeCfn([
      stackResource({
        LogicalResourceId: "Other123",
        ResourceType: "AWS::S3::Bucket",
        PhysicalResourceId: "some-bucket",
      }),
    ]);

    const error = await captureError(() =>
      resolveStackResources({
        config: baseConfig,
        resources: [{ envVar: "DATA_TABLE_NAME", logicalIdPrefix: "Data" }],
        cfnClient: cfn.client,
      }),
    );

    expect(error.message).toContain("DATA_TABLE_NAME");
    expect(error.message).toContain("Data");
    expect(error.message).toContain("example-stack");
  });
});

describe("resolveStackResources function transform", () => {
  it("applies a function transform using the provided accountId without calling STS", async () => {
    const cfn = makeCfn([
      stackResource({
        LogicalResourceId: "SdkHandlerAB12CD34",
        ResourceType: "AWS::Lambda::Function",
        PhysicalResourceId: "stg-SdkHandler-abc",
      }),
    ]);
    const sts = makeSts("111122223333");

    const resolved = await resolveStackResources({
      config: { ...baseConfig, accountId: "999988887777" },
      resources: [
        {
          envVar: "SDK_HANDLER_ARN",
          logicalIdPrefix: "SdkHandler",
          resourceType: "AWS::Lambda::Function",
          transform: (name, { region, accountId }) =>
            `arn:aws:lambda:${region}:${accountId}:function:${name}`,
        },
      ],
      cfnClient: cfn.client,
      stsClient: sts.client,
    });

    expect(resolved).toEqual({
      SDK_HANDLER_ARN: "arn:aws:lambda:eu-central-1:999988887777:function:stg-SdkHandler-abc",
    });
    expect(sts.calls).toHaveLength(0);
  });
});

describe("resolveStackResources tag transform", () => {
  it("builds the lambda ARN and resolves accountId via STS exactly once", async () => {
    const cfn = makeCfn([
      stackResource({
        LogicalResourceId: "SdkHandlerAB12CD34",
        ResourceType: "AWS::Lambda::Function",
        PhysicalResourceId: "stg-SdkHandler-abc",
      }),
      stackResource({
        LogicalResourceId: "WorkerHandlerEF56GH78",
        ResourceType: "AWS::Lambda::Function",
        PhysicalResourceId: "stg-WorkerHandler-def",
      }),
    ]);
    const sts = makeSts("111122223333");

    const resolved = await resolveStackResources({
      config: baseConfig,
      resources: [
        {
          envVar: "SDK_HANDLER_ARN",
          logicalIdPrefix: "SdkHandler",
          resourceType: "AWS::Lambda::Function",
          transform: { kind: "lambdaArn" },
        },
        {
          envVar: "WORKER_HANDLER_ARN",
          logicalIdPrefix: "WorkerHandler",
          resourceType: "AWS::Lambda::Function",
          transform: { kind: "lambdaArn" },
        },
      ],
      cfnClient: cfn.client,
      stsClient: sts.client,
    });

    expect(resolved).toEqual({
      SDK_HANDLER_ARN: "arn:aws:lambda:eu-central-1:111122223333:function:stg-SdkHandler-abc",
      WORKER_HANDLER_ARN: "arn:aws:lambda:eu-central-1:111122223333:function:stg-WorkerHandler-def",
    });
    expect(sts.calls).toHaveLength(1);
  });
});

describe("resolveStackResources iotDataEndpoint transform", () => {
  function makeIot(endpointAddress: string | undefined) {
    const calls: Array<DescribeEndpointCommand> = [];
    const client: IotLike = {
      send(command) {
        calls.push(command);
        const output: DescribeEndpointCommandOutput = { endpointAddress, $metadata: {} };
        return Promise.resolve(output);
      },
    };
    return { client, calls };
  }

  const endpointResource = stackResource({
    LogicalResourceId: "RealtimeEndpointAA21E1AA",
    ResourceType: "Custom::AWS",
    PhysicalResourceId: "beesolve-realtime-endpoint",
  });

  it("asks IoT for the Data-ATS endpoint once and does not call STS", async () => {
    const cfn = makeCfn([endpointResource]);
    const sts = makeSts("111122223333");
    const iot = makeIot("abc-ats.iot.eu-central-1.amazonaws.com");

    const resolved = await resolveStackResources({
      config: baseConfig,
      resources: [
        {
          envVar: "BEESOLVE_REALTIME_ENDPOINT",
          logicalIdPrefix: "RealtimeEndpoint",
          transform: { kind: "iotDataEndpoint" },
        },
        {
          envVar: "OTHER_ENDPOINT",
          logicalIdPrefix: "RealtimeEndpoint",
          transform: { kind: "iotDataEndpoint" },
        },
      ],
      cfnClient: cfn.client,
      stsClient: sts.client,
      iotClient: iot.client,
    });

    expect(resolved).toEqual({
      BEESOLVE_REALTIME_ENDPOINT: "abc-ats.iot.eu-central-1.amazonaws.com",
      OTHER_ENDPOINT: "abc-ats.iot.eu-central-1.amazonaws.com",
    });
    expect(iot.calls).toHaveLength(1);
    expect(iot.calls[0]?.input).toEqual({ endpointType: "iot:Data-ATS" });
    expect(sts.calls).toHaveLength(0);
  });

  it("does not need the stack resource, so it also works before the first deploy", async () => {
    const cfn = makeCfn([]);
    const iot = makeIot("abc-ats.iot.eu-central-1.amazonaws.com");

    const resolved = await resolveStackResources({
      config: baseConfig,
      resources: [
        {
          envVar: "BEESOLVE_REALTIME_ENDPOINT",
          logicalIdPrefix: "RealtimeEndpoint",
          transform: { kind: "iotDataEndpoint" },
        },
      ],
      cfnClient: cfn.client,
      iotClient: iot.client,
    });

    expect(resolved).toEqual({
      BEESOLVE_REALTIME_ENDPOINT: "abc-ats.iot.eu-central-1.amazonaws.com",
    });
  });

  it("fails when IoT returns no endpoint", async () => {
    const cfn = makeCfn([endpointResource]);

    const error = await captureError(() =>
      resolveStackResources({
        config: baseConfig,
        resources: [
          {
            envVar: "BEESOLVE_REALTIME_ENDPOINT",
            logicalIdPrefix: "RealtimeEndpoint",
            transform: { kind: "iotDataEndpoint" },
          },
        ],
        cfnClient: cfn.client,
        iotClient: makeIot(undefined).client,
      }),
    );

    expect(error.message).toMatch(/no endpointAddress/);
  });
});

describe("resolveStackResources resourceType filter", () => {
  it("chooses the resource whose type matches when a prefix is shared", async () => {
    const cfn = makeCfn([
      stackResource({
        LogicalResourceId: "DataPolicy11111111",
        ResourceType: "AWS::IAM::Policy",
        PhysicalResourceId: "data-policy",
      }),
      stackResource({
        LogicalResourceId: "Data666C94C7",
        ResourceType: "AWS::DynamoDB::Table",
        PhysicalResourceId: "stg-Data666C94C7-XYZ",
      }),
    ]);

    const resolved = await resolveStackResources({
      config: baseConfig,
      resources: [
        {
          envVar: "DATA_TABLE_NAME",
          logicalIdPrefix: "Data",
          resourceType: "AWS::DynamoDB::Table",
        },
      ],
      cfnClient: cfn.client,
    });

    expect(resolved).toEqual({ DATA_TABLE_NAME: "stg-Data666C94C7-XYZ" });
  });
});

describe("resolveStackResources shared prefix", () => {
  it("prefers the resource whose logical id is exactly the prefix over a child listed first", async () => {
    const cfn = makeCfn([
      stackResource({
        LogicalResourceId: "DsqlAccessManifest82103489",
        ResourceType: "AWS::SSM::Parameter",
        PhysicalResourceId: "/beesolve/dsql/abc123/access-manifest",
      }),
      stackResource({
        LogicalResourceId: "Dsql",
        ResourceType: "AWS::DSQL::Cluster",
        PhysicalResourceId: "abc123",
      }),
    ]);

    const resolved = await resolveStackResources({
      config: baseConfig,
      resources: [{ envVar: "DSQL_CLUSTER_ID", logicalIdPrefix: "Dsql" }],
      cfnClient: cfn.client,
    });

    expect(resolved).toEqual({ DSQL_CLUSTER_ID: "abc123" });
  });
});

describe("resolveStackResources multiple stacks", () => {
  it("looks a mapping up only in its own stack and describes every stack", async () => {
    const byStack: Record<string, ReadonlyArray<StackResourceSummary>> = {
      "stack-a": [
        stackResource({
          LogicalResourceId: "Data1",
          ResourceType: "AWS::S3::Bucket",
          PhysicalResourceId: "bucket-a",
        }),
      ],
      "stack-b": [
        stackResource({
          LogicalResourceId: "Data1",
          ResourceType: "AWS::S3::Bucket",
          PhysicalResourceId: "bucket-b",
        }),
      ],
    };
    const client: CloudFormationLike = {
      send: async (command) => ({
        $metadata: {},
        StackResourceSummaries: [...(byStack[command.input.StackName ?? ""] ?? [])],
      }),
    };

    const resolved = await resolveStackResources({
      config: { ...baseConfig, stackName: ["stack-a", "stack-b"] },
      resources: [
        { envVar: "A", logicalIdPrefix: "Data", stackName: "stack-a" },
        { envVar: "B", logicalIdPrefix: "Data", stackName: "stack-b" },
      ],
      cfnClient: client,
    });

    expect(resolved).toEqual({ A: "bucket-a", B: "bucket-b" });
  });
});

describe("resolveStackResources template mapping", () => {
  it("concatenates literal parts with resolved physical ids and transforms", async () => {
    const cfn = makeCfn([
      stackResource({
        LogicalResourceId: "LongRunningQueue1",
        ResourceType: "AWS::SQS::Queue",
        PhysicalResourceId: "https://sqs.eu-central-1.amazonaws.com/1/queue",
      }),
    ]);

    const resolved = await resolveStackResources({
      config: baseConfig,
      resources: [
        {
          envVar: "ADDITIONAL_QUEUE_URLS",
          parts: ['{"longRunning":"', { logicalIdPrefix: "LongRunningQueue" }, '"}'],
        },
      ],
      cfnClient: cfn.client,
    });

    expect(resolved).toEqual({
      ADDITIONAL_QUEUE_URLS: '{"longRunning":"https://sqs.eu-central-1.amazonaws.com/1/queue"}',
    });
  });
});
