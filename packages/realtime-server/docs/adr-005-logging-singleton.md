# ADR-005: Opt-in Logging Singleton

## Status

Accepted

## Context

IoT v2 logging is configured once per account and region through `SetV2LoggingOptions`. It writes to the `AWSIotLogsV2` log group, which IoT creates without retention when it writes its first log. Logging at INFO records every inbound and outbound publish and can cost more than the messaging.

Spikes in a fresh account showed:

- the first `setV2LoggingOptions` adds the AWS default overrides `Connection.AuthNError` and `Ping` as `DISABLED`
- `eventConfigurations` merge per event, so passing an empty or partial list never removes the defaults
- rejected handshakes are still logged as `Connect` failures at ERROR
- `disableAllLogs` keeps the role ARN and the overrides

## Decision

Logging is a separate, opt-in construct, `RealtimeLogging`, not part of `Realtime`.

- The default level is `ERROR`.
- It creates an IAM role assumable by `iot.amazonaws.com` that writes to `AWSIotLogsV2`.
- It creates the `AWSIotLogsV2` log group with retention (two weeks by default) unless `createLogGroup: false`. The custom resource depends on the log group, so IoT never creates it without retention.
- An `AwsCustomResource` calls `setV2LoggingOptions` with `roleArn` and `defaultLogLevel`, plus `eventConfigurations` only when `eventOverrides` is set. `iam:PassRole` is scoped to the role.
- On delete it calls `disableAllLogs`.

## Rationale

### 1. It is account-wide state

Two stacks that both configured logging would overwrite each other. An opt-in construct makes the owner explicit: create it once per account and region.

### 2. ERROR default

It is cheap and still shows authorization failures. Raising the level is an explicit choice.

### 3. Log group first

IoT creates the group only on its first write, so creating it first with retention has no race.

### 4. Disable on delete

Removing the stack must not leave IoT writing through a role that is about to be deleted. A deleted role is harmless while logging stays disabled.

## Consequences

- Deleting the construct disables IoT logging for the whole account and region.
- The log group is removed with the construct (`RemovalPolicy.DESTROY`). With `createLogGroup: false`, the app owns retention.
- Event overrides cannot be cleared once set. AWS defaults them for `Connection.AuthNError` and `Ping`, and the docs list this.
- At INFO, logging adds roughly 30% to the cost of a typical deployment.

## Alternatives Considered

### Always create logging inside `Realtime`

A second `Realtime` in the same account would conflict, and deleting one stack would disable logging for the others.

### Leave logging to the app

Every app would repeat the role, the retention and the PassRole scoping, and a forgotten log group would keep logs forever.

### Set the level to INFO by default

It is useful for debugging but costs more than the messaging for chatty apps.
