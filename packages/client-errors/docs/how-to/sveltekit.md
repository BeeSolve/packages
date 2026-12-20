# How to: Report Errors from a SvelteKit App

## Prerequisites

- SvelteKit 3. The hook below uses the `kind` field of `HandleClientError`, which is `"app"`, `"framework"` or `"unknown"` on the client.
- The reporter is deployed on the app's distribution, see [Getting Started](./getting-started.md).
- A SvelteKit app served behind that distribution (for example with `kit-on-lambda`).

## Steps

### 1. Install

```sh
bun add @beesolve/client-errors
```

### 2. Wire `hooks.client.ts`

`init` registers the global listeners once. `handleError` forwards errors that SvelteKit catches itself (load functions, rendering) and would otherwise never reach `window`.

```ts
import { reportClientErrors, reportError } from "@beesolve/client-errors";
import type { ClientInit, HandleClientError } from "@sveltejs/kit/hooks";

export const init: ClientInit = () => {
  reportClientErrors({ release: __APP_VERSION__ });
};

export const handleError: HandleClientError = ({ error, kind }) => {
  if (kind !== "unknown") return;

  reportError(error);
};
```

Only errors with `kind === "unknown"` (thrown by your code or code it calls) are reported. This skips `"app"` errors thrown with `error()` and `"framework"` errors such as 404. `__APP_VERSION__` is an example `define` from your Vite config, any string works for `release`.

### 3. Match the path

`reportClientErrors` posts to `/report-error` by default. If you set `reportPath` on the construct, pass the same value as `endpoint`.

## Common Pitfalls

- `reportError` does nothing until `reportClientErrors` has run. Calling it from `handleError` is safe because `init` runs first.
- Errors thrown during server rendering are not reported. This package covers the browser only.
- Do not create a SvelteKit route at the report path. The distribution behavior answers it before the app sees the request.

## See Also

- [Getting Started](./getting-started.md)
- [React SPA](./spa.md)
