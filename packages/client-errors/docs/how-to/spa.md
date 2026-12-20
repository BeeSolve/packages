# How to: Report Errors from a React SPA

## Prerequisites

- A React SPA on an S3 website origin (or `StaticWebsite`) behind a CloudFront distribution.
- An `AuthGateway` for the SPA, with `/auth/*` on the same distribution.
- The reporter is deployed on that distribution, see [Getting Started](./getting-started.md).

## Steps

### 1. Install

```sh
bun add @beesolve/client-errors
```

### 2. Register before rendering

Call `reportClientErrors()` before `createRoot` so errors thrown while mounting are caught.

```tsx
import { reportClientErrors } from "@beesolve/client-errors";
import { createRoot } from "react-dom/client";

import { App } from "./app";

reportClientErrors({ release: import.meta.env.VITE_RELEASE });

const root = document.getElementById("root");
if (root == null) throw new Error("Missing #root element");

createRoot(root).render(<App />);
```

### 3. Add an error boundary

React catches render errors itself, so they never reach `window`. Forward them with `reportError`.

```tsx
import { reportError } from "@beesolve/client-errors";
import { Component, type ReactNode } from "react";

interface Props {
  readonly children: ReactNode;
}

export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    reportError(error);
  }

  render() {
    return this.state.failed ? <p>Something went wrong.</p> : this.props.children;
  }
}
```

Wrap `<App />` in `<ErrorBoundary>` inside `createRoot(...).render(...)`.

### 4. Place the construct when stacks are split

Create `ClientErrorsReporter` where both the host `AuthGateway` and the `Distribution` can be referenced. It adds one behavior to the distribution and one Lambda. It adds no Lambda@Edge function. CDK cross-stack references work as usual.

If the `AuthGateway` and the `Distribution` are in different stacks, create the reporter in one of them and pass the construct of the other stack in:

```ts
const reporter = new ClientErrorsReporter(authStack, "ClientErrors", {
  auth: authStack.auth,
  distribution: webStack.distribution,
});
```

## Common Pitfalls

- A distribution error response such as 404 to `/app.html` (or `/index.html`) matches on status code. The report endpoint always answers `204`, so the error response never applies to it.
- The SPA and the report path must share one origin. A different domain would not carry the session cookie.
- `reportError` does nothing before `reportClientErrors` has run, so keep the registration at the top of the entry file.

## See Also

- [Getting Started](./getting-started.md)
- [SvelteKit](./sveltekit.md)
