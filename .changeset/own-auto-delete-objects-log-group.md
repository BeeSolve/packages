---
"@beesolve/cdk-constructs": minor
"@beesolve/image-optimizer": patch
---

`@beesolve/cdk-constructs`: new `ownAutoDeleteObjectsLogGroup(stack, { retention? })`. It gives the Lambda behind `autoDeleteObjects: true` a log group owned and deleted by the stack, makes every auto-delete custom resource depend on it, and removes `logs:CreateLogGroup` from the provider role so late log delivery cannot recreate the group after the stack is deleted.

`@beesolve/image-optimizer`: the README and getting-started guide point to `ownAutoDeleteObjectsLogGroup` for the log group the intermediate bucket's `autoDeleteObjects` provider leaves behind.
