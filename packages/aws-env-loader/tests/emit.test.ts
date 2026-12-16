import { describe, expect, it } from "bun:test";

import * as v from "valibot";

import { buildEmittedTarget, emittedTargetSchema, stripCdkHash } from "../src/emit.ts";
import type { BuildEmittedTargetProps } from "../src/emit.ts";

const base: Omit<BuildEmittedTargetProps, "entries"> = {
  stackName: "example-stack",
  region: "eu-central-1",
};

describe("stripCdkHash", () => {
  it("strips a trailing 8 uppercase hex suffix", () => {
    expect(stripCdkHash("Data666C94C7")).toBe("Data");
  });

  it("keeps ids without a hash suffix", () => {
    expect(stripCdkHash("Data")).toBe("Data");
  });

  it("strips only the final hash from multi-segment ids", () => {
    expect(stripCdkHash("ApiHandlerServiceRoleAB12CD34")).toBe("ApiHandlerServiceRole");
  });

  it("keeps a bare 8-hex id unchanged", () => {
    expect(stripCdkHash("AB12CD34")).toBe("AB12CD34");
  });

  it("does not strip lowercase hex", () => {
    expect(stripCdkHash("Dataab12cd34")).toBe("Dataab12cd34");
  });
});

describe("buildEmittedTarget", () => {
  it("maps a Ref to a logical id prefix", () => {
    const config = buildEmittedTarget({
      ...base,
      entries: [{ envVar: "DATA_TABLE_NAME", value: { intrinsic: { Ref: "Data666C94C7" } } }],
    });
    expect(config.resources).toEqual([{ envVar: "DATA_TABLE_NAME", logicalIdPrefix: "Data" }]);
  });

  it("maps GetAtt Arn to a prefix with the lambdaArn tag", () => {
    const config = buildEmittedTarget({
      ...base,
      entries: [
        {
          envVar: "SDK_HANDLER_ARN",
          value: { intrinsic: { "Fn::GetAtt": ["SdkHandlerAB12CD34", "Arn"] } },
        },
      ],
    });
    expect(config.resources).toEqual([
      {
        envVar: "SDK_HANDLER_ARN",
        logicalIdPrefix: "SdkHandler",
        transform: { kind: "lambdaArn" },
      },
    ]);
  });

  it("maps GetAtt endpointAddress to a prefix with the iotDataEndpoint tag", () => {
    const config = buildEmittedTarget({
      ...base,
      entries: [
        {
          envVar: "BEESOLVE_REALTIME_ENDPOINT",
          value: { intrinsic: { "Fn::GetAtt": ["RealtimeEndpointAA21E1AA", "endpointAddress"] } },
        },
      ],
    });
    expect(config.resources).toEqual([
      {
        envVar: "BEESOLVE_REALTIME_ENDPOINT",
        logicalIdPrefix: "RealtimeEndpoint",
        transform: { kind: "iotDataEndpoint" },
      },
    ]);
  });

  it("routes literals to staticEnv", () => {
    const config = buildEmittedTarget({
      ...base,
      entries: [{ envVar: "BASE_URI", value: "https://example.test" }],
    });
    expect(config.config.staticEnv).toEqual({ BASE_URI: "https://example.test" });
    expect(config.resources).toEqual([]);
  });

  it("collapses identical duplicates", () => {
    const entry = { envVar: "DATA_TABLE_NAME", value: { intrinsic: { Ref: "Data666C94C7" } } };
    const config = buildEmittedTarget({ ...base, entries: [entry, entry] });
    expect(config.resources).toHaveLength(1);
  });

  it("throws on conflicting duplicates naming the env var", () => {
    expect(() =>
      buildEmittedTarget({
        ...base,
        entries: [
          { envVar: "DATA_TABLE_NAME", value: { intrinsic: { Ref: "Data666C94C7" } } },
          { envVar: "DATA_TABLE_NAME", value: { intrinsic: { Ref: "Other666C94C7" } } },
        ],
      }),
    ).toThrow(/DATA_TABLE_NAME.*"Data".*"Other"/);
  });

  it("throws on a literal conflicting with a token", () => {
    expect(() =>
      buildEmittedTarget({
        ...base,
        entries: [
          { envVar: "DATA_TABLE_NAME", value: "literal" },
          { envVar: "DATA_TABLE_NAME", value: { intrinsic: { Ref: "Data666C94C7" } } },
        ],
      }),
    ).toThrow(/DATA_TABLE_NAME/);
  });

  it("throws on unsupported intrinsics naming the env var", () => {
    expect(() =>
      buildEmittedTarget({
        ...base,
        entries: [{ envVar: "QUEUE_URL", value: { intrinsic: { "Fn::Select": [0, ["a", "b"]] } } }],
      }),
    ).toThrow(/QUEUE_URL.*"Fn::Select".*not support.*staticEnv.*intrinsicRules/);
  });

  it("emits a template mapping for a join of literals and resources", () => {
    const config = buildEmittedTarget({
      ...base,
      entries: [
        {
          envVar: "ADDITIONAL_QUEUE_URLS",
          value: {
            intrinsic: {
              "Fn::Join": ["", ['{"longRunning":"', { Ref: "LongRunningQueueA64C8547" }, '"}']],
            },
          },
        },
      ],
    });

    expect(config.resources).toEqual([
      {
        envVar: "ADDITIONAL_QUEUE_URLS",
        parts: ['{"longRunning":"', { logicalIdPrefix: "LongRunningQueue" }, '"}'],
      },
    ]);
  });

  it("keeps the separator between joined parts and tags parts with their stack", () => {
    const config = buildEmittedTarget({
      ...base,
      stackName: ["stack-a", "stack-b"],
      entries: [
        {
          envVar: "LIST",
          stackName: "stack-b",
          value: { intrinsic: { "Fn::Join": [",", [{ Ref: "QueueAAAAAAAA" }, "literal"]] } },
        },
      ],
    });

    expect(config.resources).toEqual([
      {
        envVar: "LIST",
        parts: [{ logicalIdPrefix: "Queue", stackName: "stack-b" }, ",", "literal"],
      },
    ]);
  });

  it("reports every unsupported env var in one error, without duplicates", () => {
    const unsupported = { "Fn::Select": [0, ["a", "b"]] };
    let message = "";
    try {
      buildEmittedTarget({
        ...base,
        entries: [
          { envVar: "FIRST", value: { intrinsic: unsupported } },
          { envVar: "FIRST", value: { intrinsic: unsupported } },
          { envVar: "SECOND", value: { intrinsic: { "Fn::Sub": "x" } } },
        ],
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toStartWith("2 env vars cannot be emitted:");
    expect(message).toMatch(/- Env var FIRST .*\n- Env var SECOND /);
  });

  it("throws on pseudo parameter refs", () => {
    expect(() =>
      buildEmittedTarget({
        ...base,
        entries: [{ envVar: "REGION", value: { intrinsic: { Ref: "AWS::Region" } } }],
      }),
    ).toThrow(/REGION/);
  });

  it("throws on non-Arn GetAtt attributes", () => {
    expect(() =>
      buildEmittedTarget({
        ...base,
        entries: [
          {
            envVar: "TABLE_STREAM",
            value: { intrinsic: { "Fn::GetAtt": ["Data666C94C7", "StreamArn"] } },
          },
        ],
      }),
    ).toThrow(/TABLE_STREAM.*StreamArn/);
  });

  it("passes secrets through and lets them win over walked entries", () => {
    const config = buildEmittedTarget({
      ...base,
      entries: [
        { envVar: "API_KEY", value: { intrinsic: { Ref: "ApiKey666C94C7" } } },
        { envVar: "BASE_URI", value: "https://example.test" },
      ],
      secrets: [{ secretId: "example/secrets", envVars: ["API_KEY", "HMAC_SECRET"] }],
    });
    expect(config.config.secretId).toBe("example/secrets");
    expect(config.secrets).toEqual([{ envVar: "API_KEY" }, { envVar: "HMAC_SECRET" }]);
    expect(config.resources).toEqual([]);
    expect(config.config.staticEnv).toEqual({ BASE_URI: "https://example.test" });
  });

  it("lets the staticEnv prop override walked literals", () => {
    const config = buildEmittedTarget({
      ...base,
      entries: [{ envVar: "BASE_URI", value: "https://deployed.example.test" }],
      staticEnv: { BASE_URI: "https://local.example.test", EXTRA: "1" },
    });
    expect(config.config.staticEnv).toEqual({
      BASE_URI: "https://local.example.test",
      EXTRA: "1",
    });
  });

  it("throws on more than one distinct secretId", () => {
    expect(() =>
      buildEmittedTarget({
        ...base,
        entries: [],
        secrets: [
          { secretId: "example/a", envVars: ["A"] },
          { secretId: "example/b", envVars: ["B"] },
        ],
      }),
    ).toThrow(/secretId.*example\/a.*example\/b/);
  });

  it("produces output that satisfies the emitted target schema", () => {
    const config = buildEmittedTarget({
      ...base,
      profile: "example-profile",
      entries: [
        { envVar: "DATA_TABLE_NAME", value: { intrinsic: { Ref: "Data666C94C7" } } },
        { envVar: "BASE_URI", value: "https://example.test" },
      ],
      secrets: [{ secretId: "example/secrets", envVars: ["API_KEY"] }],
    });
    expect(v.parse(emittedTargetSchema, config)).toEqual(config);
    expect(config.config.profile).toBe("example-profile");
  });

  it("turns a Secrets Manager dynamic reference into a secret mapping instead of a literal", () => {
    const secretId = "arn:aws:secretsmanager:eu-central-1:111122223333:secret:stg/secrets";
    const config = buildEmittedTarget({
      ...base,
      entries: [
        {
          envVar: "HMAC_SECRET",
          value: `{{resolve:secretsmanager:${secretId}:SecretString:HMAC_SECRET::}}`,
        },
        { envVar: "API_KEY", value: `{{resolve:secretsmanager:${secretId}:SecretString:KEY::}}` },
        { envVar: "STAGE", value: "stg" },
      ],
    });
    expect(config.config.secretId).toBe(secretId);
    expect(config.secrets).toEqual([
      { envVar: "HMAC_SECRET" },
      { envVar: "API_KEY", jsonKey: "KEY" },
    ]);
    expect(config.config.staticEnv).toEqual({ STAGE: "stg" });
  });

  it("rejects a Secrets Manager reference that pins a version", () => {
    expect(() =>
      buildEmittedTarget({
        ...base,
        entries: [
          {
            envVar: "X",
            value: "{{resolve:secretsmanager:stg/secrets:SecretString:X:AWSPREVIOUS:}}",
          },
        ],
      }),
    ).toThrow("cannot follow");
  });
});
