# @beesolve/lambda-function-url-protection

## 2.0.0

### Major Changes

- 77f0424: Breaking: `protectFetch` and `protectHandler` now throw when called while `ORIGIN_TOKEN` is unset or empty, instead of passing requests through. Handlers shared with non-token origins must not be wrapped for those deployments.

## 1.1.0

### Minor Changes

- 6ec55ac: `allowedOrigins: []` now configures no CORS on the Function URL. Before, the Function URL always answered with `Access-Control-Allow-Origin` for every origin (the default `["*"]`), which reached browsers through CloudFront even when the site is only used on its own origin. The default is unchanged.

## 1.0.2

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.

## 1.0.1

### Patch Changes

- d3835a5: `@types/aws-lambda` is now a dependency instead of a dev dependency. The published type declarations import from `aws-lambda`, so consumers without `@types/aws-lambda` installed got type errors such as TS2883 ("cannot be named without a reference to ...").

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

## 0.2.1

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.

## 0.2.0

### Minor Changes

- 961fa96: Make origin-token enforcement opt-in by environment. `protectFetch` and `protectHandler` now enforce the token only when `ORIGIN_TOKEN` is set to a non-empty value; when it is unset or empty they pass the request through to the wrapped handler. Once enforcement is engaged it is still fail-closed (a missing or mismatched `x-origin-token` header is rejected with a 403). This lets a single handler be wrapped unconditionally and deployed behind both a token-protected Function URL origin and a non-token origin (such as an API Gateway origin). Supersedes the previous "reject when `ORIGIN_TOKEN` is unset" behavior (see ADR-002).

## 0.1.1

### Patch Changes

- 9924819: Relax `protectHandler`'s generic result type. The `Result` type parameter is no longer constrained to `APIGatewayProxyResult`, so handlers returning a v1 result, a v2 result, or a union of both compose without a cast. The wrapper's only introduced shape is the 403 proxy result, which is a valid v2 structured result.

## 0.1.0

### Minor Changes

- 394aeca: Initial release: fail-closed origin-token protection for Lambda Function URL behind CloudFront (protectFetch/protectHandler runtime wrappers + protectedFunctionUrlOrigin CDK helper).
