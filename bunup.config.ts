import type { DefineWorkspaceItem } from "bunup";
import { defineWorkspace } from "bunup";

// https://bunup.dev/docs/guide/workspaces

// bunup builds workspace packages concurrently. With `clean` enabled (the
// default) each package removes and recreates its own `dist` in parallel, and
// bunup's post-build file reads race against another package's clean, failing
// intermittently with `ENOENT: no such file or directory, open '.../dist/*.js'`.
// The failing file changes run to run, confirming a clean/build race rather
// than a genuine error. We disable bunup's per-package clean here and instead
// clean every `dist` once, up front and sequentially, in `scripts/cleanDist.ts`
// (invoked before bunup via the root `build` script), which removes the race
// while still producing a clean output directory.
// @see https://bunup.dev/docs/guide/workspaces
const workspace: Array<DefineWorkspaceItem> = [
  {
    name: "@beesolve/dmarc-parser",
    root: "packages/dmarc-parser",
    config: {
      entry: ["index.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/dmarc-reports",
    root: "packages/dmarc-reports",
    config: {
      entry: ["index.ts", "cdk.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/dmarc-consumer",
    root: "packages/dmarc-consumer",
    config: {
      entry: [
        "report.ts",
        "domain.ts",
        "dns.ts",
        "dnsRecord.ts",
        "processingStats.ts",
        "realtime.ts",
        "sdk.ts",
        "cdk.ts",
      ],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/helpers",
    root: "packages/helpers",
    config: {
      entry: ["index.ts", "bun.ts"],
    },
  },
  {
    name: "@beesolve/ip-info",
    root: "packages/ip-info",
    config: {
      entry: ["index.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/cdk-constructs",
    root: "packages/cdk-constructs",
    config: {
      entry: ["index.ts"],
    },
  },
  {
    name: "@beesolve/cdk-email-alarms",
    root: "packages/cdk-email-alarms",
    config: {
      entry: ["index.ts"],
    },
  },
  {
    name: "@beesolve/email-service",
    root: "packages/service-email",
    config: {
      entry: ["cdk.ts", "sdk.ts", "templating.ts", "events.ts"],
      // types inferred via tsgo because of complex types like valibot are exported
      // @see: https://bunup.dev/docs/guide/typescript-declarations.html#infer-types
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/sqs-handler",
    root: "packages/sqs-handler",
    config: {
      entry: ["index.ts", "cdk.ts"],
    },
  },
  {
    name: "@beesolve/lambda-fetch-api",
    root: "packages/lambda-fetch-api",
    config: {
      entry: ["index.ts"],
    },
  },
  {
    name: "@beesolve/action-tokens",
    root: "packages/action-tokens",
    config: {
      entry: ["cdk.ts", "sdk.ts", "model.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/auth-service",
    root: "packages/service-auth",
    config: {
      entry: [
        "api.ts",
        "cdk.ts",
        "sdk.ts",
        "sessionAuthorizer.ts",
        "index.ts",
        "events.ts",
        "sveltekit.ts",
      ],
      // tsconfig.dts.json excludes authorizer.ts and sdkHandler.ts (lambda-only
      // handlers not exported as modules). api.ts is included but its `handler`
      // export uses an explicit type annotation to avoid tsgo TS2883.
      preferredTsconfig: "./tsconfig.dts.json",
      // types inferred via tsgo because of complex types like valibot are exported
      // @see: https://bunup.dev/docs/guide/typescript-declarations.html#infer-types
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/lambda-keep-active",
    root: "packages/lambda-keep-active",
    config: {
      entry: ["index.ts", "runtime.ts"],
      // dts: {
      //   inferTypes: true,
      //   tsgo: true,
      // },
    },
  },
  {
    name: "@beesolve/lambda-function-url-protection",
    root: "packages/lambda-function-url-protection",
    config: {
      entry: ["index.ts", "runtime.ts"],
    },
  },
  {
    name: "@beesolve/dmarc-dashboard",
    root: "packages/dmarc-dashboard",
    config: {
      entry: ["cdk.ts"],
      preferredTsconfig: "./tsconfig.cdk.json",
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/email-service-dashboard",
    root: "packages/service-email-dashboard",
    config: {
      entry: ["cdk.ts"],
      preferredTsconfig: "./tsconfig.cdk.json",
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/hmac",
    root: "packages/hmac",
    config: {
      entry: ["index.ts", "url.ts"],
    },
  },
  {
    name: "@beesolve/dynamo-helpers",
    root: "packages/helpers-dynamo",
    config: {
      entry: ["index.ts"],
    },
  },
  {
    name: "@beesolve/dsql-helpers",
    root: "packages/helpers-dsql",
    config: {
      entry: ["index.ts", "cdk.ts", "admin.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/analytics-processor",
    root: "packages/analytics-processor",
    config: {
      entry: ["index.ts", "cdk.ts", "sdk.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/analytics-dashboard",
    root: "packages/analytics-dashboard",
    config: {
      entry: ["cdk.ts"],
      preferredTsconfig: "./tsconfig.cdk.json",
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/aws-env-loader",
    root: "packages/aws-env-loader",
    config: {
      entry: ["index.ts", "cli.ts", "cdk.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/image-optimizer",
    root: "packages/image-optimizer",
    config: {
      entry: ["index.ts", "cdk.ts", "local.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/realtime-core",
    root: "packages/realtime-core",
    config: {
      entry: ["index.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/realtime-client",
    root: "packages/realtime-client",
    config: {
      entry: ["index.ts", "transport.ts", "paho.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/realtime-server",
    root: "packages/realtime-server",
    config: {
      entry: ["cdk.ts", "authorizer.ts", "publish.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/file-storage",
    root: "packages/file-storage",
    config: {
      entry: ["index.ts", "client.ts", "cdk.ts"],
      dts: {
        inferTypes: true,
        tsgo: true,
      },
    },
  },
  {
    name: "@beesolve/client-errors",
    root: "packages/client-errors",
    config: [
      {
        entry: ["src/index.ts"],
        dts: {
          inferTypes: true,
          tsgo: true,
        },
      },
      {
        entry: ["cdk.ts"],
        preferredTsconfig: "./tsconfig.cdk.json",
        dts: {
          inferTypes: true,
          tsgo: true,
        },
      },
    ],
  },
  {
    name: "@beesolve/image-optimizer-local",
    root: "packages/image-optimizer-local",
    config: {
      entry: ["cli.ts"],
    },
  },
];

export default defineWorkspace(
  workspace.map((item) => ({
    ...item,
    config: Array.isArray(item.config)
      ? item.config.map((entry) => ({ ...entry, clean: false }))
      : { ...item.config, clean: false },
  })),
);
