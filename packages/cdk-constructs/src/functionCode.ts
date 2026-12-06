import { tmpdir } from "node:os";
import { basename, extname, resolve } from "node:path";

import { RemovalPolicy } from "aws-cdk-lib";
import { Architecture, Code, type FunctionProps, LoggingFormat } from "aws-cdk-lib/aws-lambda";
import type { NodejsFunctionProps } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, type LogGroupProps, RetentionDays } from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";

import { type EsbuildTarget, esmBuildSync } from "./esbuildBuild";

export type NodejsFunctionBaseProps = Omit<
  NodejsFunctionProps,
  | "runtime"
  | "architecture"
  | "logGroup"
  | "entry"
  | "handler"
  | "code"
  | "bundling"
  | "awsSdkConnectionReuse"
> & {
  readonly entry: `${string}.ts` | `${string}/` | `${string}.zip`;
  readonly logGroupProps?: LogGroupProps;
  readonly loggingFormat?: LoggingFormat;
  readonly architecture?: typeof Architecture.ARM_64;
  readonly handler?: string;
};

export function parseHandlerName(entry: string): string {
  return `${basename(entry, extname(entry))}.handler`;
}

export function toFunctionProps(props: {
  readonly scope: Construct;
  readonly id: string;
  readonly target: EsbuildTarget;
  readonly props: NodejsFunctionBaseProps;
}): Omit<FunctionProps, "runtime"> {
  const {
    entry,
    handler,
    logGroupProps = {
      retention: RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    },
    loggingFormat = LoggingFormat.JSON,
    ...rest
  } = props.props;

  const shouldBuild = entry.endsWith(".ts");

  if (!shouldBuild && handler == null) {
    throw Error(
      `Missing "handler". When using prebuilt code (entry ends with "/" or ".zip") you must provide the "handler" property in the format "filename.functionName".`,
    );
  }
  const outDir = shouldBuild
    ? resolve(`${tmpdir()}/cdk.out/beesolve-nodejs-bundling-${props.id}-${Date.now()}`)
    : entry;

  if (shouldBuild) {
    esmBuildSync({
      entryPoints: [entry],
      outDir,
      target: props.target,
    });
  }

  return {
    ...rest,
    code: Code.fromAsset(outDir),
    architecture: Architecture.ARM_64,
    handler: handler ?? parseHandlerName(entry),
    logGroup: new LogGroup(props.scope, `${props.id}LogGroup`, logGroupProps),
    loggingFormat,
  };
}
