# How to: Enable IoT Logging

IoT logging is opt-in. `Realtime` does not turn it on.

## Steps

```ts
import { RealtimeLogging } from "@beesolve/realtime-server/cdk";
import { RetentionDays } from "aws-cdk-lib/aws-logs";

new RealtimeLogging(this, "RealtimeLogging", {
  level: "ERROR",
  retention: RetentionDays.ONE_MONTH,
});
```

| Prop             | Default   | Description                                                                    |
| ---------------- | --------- | ------------------------------------------------------------------------------ |
| `level`          | `"ERROR"` | Default level: `ERROR`, `WARN`, `INFO` or `DEBUG`.                             |
| `retention`      | two weeks | Retention of the `AWSIotLogsV2` log group.                                     |
| `createLogGroup` | `true`    | Creates the log group first so it has retention. IoT would create one without. |
| `eventOverrides` | none      | `{ eventType, level }` entries. `level` may also be `DISABLED`.                |

## Pitfalls

- **Account and region singleton.** Create at most one `RealtimeLogging` per account and region. Deleting the stack disables IoT logging for the whole account and region.
- AWS defaults `Connection.AuthNError` and `Ping` to `DISABLED`. IoT merges overrides per event and never removes these defaults, so passing an empty list does not clear them.
- Rejected handshakes are still logged as `Connect` failures with `AUTHORIZATION_FAILURE`.
- INFO logs every publish in and out (about 400 bytes per event) and can cost more than the messaging itself. It adds roughly 30% in the cost example in the README.
- Use `createLogGroup: false` only if you already manage the `AWSIotLogsV2` group.

## Troubleshooting: "AWSIotLogsV2 already exists"

The deploy fails with `Resource of type 'AWS::Logs::LogGroup' with identifier 'AWSIotLogsV2' already exists`. IoT logging was enabled in this account and region before, outside this stack, so IoT created the log group itself. That group usually has no retention.

Check the existing group and the current logging options:

```sh
aws logs describe-log-groups --log-group-name-prefix AWSIotLogsV2 \
  --query 'logGroups[].{name:logGroupName,retentionDays:retentionInDays,bytes:storedBytes}'
aws iot get-v2-logging-options
```

Then pick one option.

**Option A: let the stack own the group.** You lose the existing IoT logs. Export them first if you need them. Delete the group and deploy again with the default `createLogGroup: true`:

```sh
aws logs delete-log-group --log-group-name AWSIotLogsV2
```

**Option B: keep the existing group.** Set `createLogGroup: false` and give the group a retention yourself, because the stack no longer manages it:

```sh
aws logs put-retention-policy --log-group-name AWSIotLogsV2 --retention-in-days 14
```

Add `--profile <profile>` and `--region <region>` to every command if you don't use the defaults. Run the commands in the region of the `Realtime` stack.

If `get-v2-logging-options` shows a `roleArn` that points to a deleted role, `RealtimeLogging` replaces it on deploy. You don't need to clean it up first.

## See Also

- [Getting Started](./getting-started.md)
