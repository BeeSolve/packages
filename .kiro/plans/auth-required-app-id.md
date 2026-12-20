# Required `appId` on auth-service constructs

## Status: Not Started

## Problem Statement

`AuthGateway` and `AuthService` publish auth events with source `beesolve.auth.${appId ?? "api"}`. When `appId` is left out, every deployment in an account publishes `beesolve.auth.api` on the `default` bus. EventBridge rules broadcast, so one sign-in fires the e-mail consumer of every app that also left `appId` out, and the user gets one sign-in e-mail per app. This was seen in shared-dev: signing in to the client-errors sample dashboard also sent a code from another app's gateway in the same account.

ADR-006 made `appId` optional to stay backward compatible. The default is the trap: nothing warns at synth time, and the second app only finds out when users get extra e-mails. Making `appId` required forces each deployment to name its event source.

The samples already set a distinct `appId` (done on `feat/client-errors`). This plan changes the library in the next major release of `@beesolve/auth-service` (currently `2.1.0`, next `3.0.0`).

## Architecture / Approach

### Types and Schemas

`CoreProps` in `packages/service-auth/cdk.ts` (shared by `AuthGateway` and `AuthService`):

```ts
/**
 * Application identifier. The auth event `source` becomes `beesolve.auth.<appId>`.
 * Use a value unique among the deployments that share an EventBridge bus, or they
 * receive each other's events (e.g. one sign-in e-mails a code from every app).
 * Set `"api"` to keep the source used by 2.x when no `appId` was given.
 */
readonly appId: string;
```

### Public API Surface

- `appId` changes from `string | undefined` to `string`. No other prop or field changes.
- `eventSource` stays the public, resolved field consumers match on.
- Validation in the constructor: when `appId` is not a CDK token, it must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$`. Otherwise throw `Error("appId must be 1-63 characters of letters, digits, '.', '_' or '-', starting with a letter or digit")`. Tokens are not validated.

### Cross-Package Dependencies

No new dependencies. Downstream packages that construct an `AuthGateway` in tests or docs must pass `appId`:

- `packages/analytics-dashboard`, `packages/dmarc-dashboard`, `packages/service-email-dashboard`, `packages/client-errors`, `packages/dashboard-kit` (tests, README, `docs/how-to/getting-started.md`).
- The dashboards only read `auth.eventSource` / `auth.eventBus`, so their source code does not change.

### Key Design Decisions

- **Required prop over a derived default.** Deriving a source from the stack name and construct path would be unique, but it changes the source silently on a stack rename or a construct move, and the value is hard to predict when writing a consumer in another repo. A required, user-chosen id is explicit and stable.
- **No `"api"` fallback.** The fallback is the cause of the collision. Users who want the 2.x source can set `appId: "api"` on purpose, which makes the upgrade a one-line change with no consumer changes.
- **Format check at synth.** A typo with spaces or `*` would produce a source no consumer pattern matches. Catching it at synth costs one regex. The 63-char cap keeps `beesolve.auth.<appId>` well under the 256-char EventBridge limit.
- **Uniqueness is not enforced.** Two stacks can still pick the same `appId`. The construct cannot see other stacks, so this is documented instead.
- **Major bump.** `@beesolve/auth-service` is `>= 1.0.0`, and a new required prop breaks every caller (see versioning rule).

## Execution Instructions

This plan is executed by a main session that spawns one subagent per task.
After each task, the user reviews changes and signals "continue" to proceed.

**Check gates** (run after every task):

1. `bun run check` (oxfmt + oxlint)
2. `bun run type-check` (tsc per workspace package)
3. `bun test` (tests across all packages; 2 known pre-existing failures from a leaked `mock.module("@aws-sdk/client-eventbridge")` in `packages/dmarc-reports/tests/handler.test.ts`)

**Rules for subagents:**

- Each task must be self-contained
- No commits - leave changes uncommitted for review
- Follow the project's code style (see `.kiro/steering/`)
- If check gates fail on unrelated existing issues, note them but don't fix
- Do not touch unrelated uncommitted work in `packages/service-auth` (passkey management: `README.md`, `sdkHandler.ts`, `src/account.ts`, `docs/adr-017-*`, `tests/passkeyManagement.test.ts`, `.changeset/auth-service-passkey-management.md`) unless the task says so. If a file you must edit has such changes, edit only the lines this task needs.
- Never mention private projects in code, docs, changesets or commit messages

**Operational notes:**

- Package names differ from directory names: `packages/service-auth/` is `@beesolve/auth-service`
- ADRs live in `packages/<name>/docs/`

## Tasks

### Task 1: Make `appId` required in auth-service

- [ ] In `packages/service-auth/cdk.ts`, make `CoreProps.appId` a required `string` with the JSDoc from "Types and Schemas".
- [ ] Replace both `` `beesolve.auth.${props.appId ?? "api"}` `` (in `AuthGateway` and `AuthService`) with one call to a module-private `eventSourceFor(appId: string): string` defined below the exported members. It validates the format with `Token.isUnresolved` (from `aws-cdk-lib`) skipping tokens, throws the error from "Public API Surface", and returns `beesolve.auth.${appId}`.
- [ ] Update every `new AuthGateway` / `new AuthService` in `packages/service-auth/tests/cdk.test.ts` to pass `appId`.
- [ ] Tests in `packages/service-auth/tests/cdk.test.ts`: `eventSource` equals `beesolve.auth.<appId>`; the handler env `EVENT_SOURCE` has the same value; `appId: "api"` gives `beesolve.auth.api`; `appId: "bad id"` and `appId: ""` throw; a token `appId` (e.g. `Lazy.string`) does not throw.

**Files:** `packages/service-auth/cdk.ts`, `packages/service-auth/tests/cdk.test.ts`

**Acceptance criteria:** `bun test packages/service-auth/tests/cdk.test.ts` passes; `cd packages/service-auth && bun run type-check` passes.

---

### Task 2: ADR, changeset and auth-service docs

- [ ] New ADR `packages/service-auth/docs/adr-018-required-app-id.md` (018 because 017 is taken by the passkey work). Status Accepted. Context: the shared-bus collision described in the Problem Statement, described generically. Decision, rationale and alternatives from "Key Design Decisions" (derived default, required prop, keep optional with better docs).
- [ ] In `docs/adr-006-multi-app-event-isolation.md`, change Status to `Superseded by ADR-018 (appId is required)` and add a one-line pointer under it. Do not rewrite the rest.
- [ ] Changeset `.changeset/auth-service-required-app-id.md`: `"@beesolve/auth-service": major`. Body: `appId` is required; migration is `appId: "api"` to keep the 2.x source, or a new id plus redeploying consumers that hardcode the old source.
- [ ] Docs: `README.md` props table row for `appId` (required, no default) and the events line near "All events are emitted on the configured bus"; `DOCS.md`; every `new AuthGateway`/`new AuthService` snippet in `docs/how-to/*.md` gets an `appId`; rewrite "Option 2" and the "Two apps on one shared bus cross-fire" pitfall in `docs/how-to/consuming-events.md` so `appId` is always set and the remaining risk is reusing the same `appId`.
- [ ] `docs/adr-008-auth-service-package-extraction.md` line 65 mentions an `eventSource` prop that no longer exists: leave ADR-008 as historical, no edit.

**Files:** `packages/service-auth/docs/adr-018-required-app-id.md`, `packages/service-auth/docs/adr-006-multi-app-event-isolation.md`, `.changeset/auth-service-required-app-id.md`, `packages/service-auth/README.md`, `packages/service-auth/DOCS.md`, `packages/service-auth/docs/how-to/*.md`

**Acceptance criteria:** `bun run check` passes; `grep -rn "new AuthGateway\|new AuthService" packages/service-auth/README.md packages/service-auth/DOCS.md packages/service-auth/docs/how-to` shows `appId` in every snippet; no doc still says `appId` is optional or defaults to `beesolve.auth.api`.

---

### Task 3: Downstream packages

- [ ] Pass `appId` in every `new AuthGateway` in `packages/analytics-dashboard/tests/cdk.test.ts`, `packages/dmarc-dashboard/tests/cdk.test.ts`, `packages/service-email-dashboard/tests/cdk.test.ts`, `packages/client-errors/tests/cdk.test.ts` (both gateways, distinct ids), `packages/dashboard-kit/tests/cdk.test.ts`.
- [ ] Add `appId` to the `AuthGateway` snippets in the READMEs and `docs/how-to/getting-started.md` of analytics-dashboard, dmarc-dashboard, service-email-dashboard and client-errors (client-errors: host and dashboard gateways get distinct ids, with one sentence that two gateways in one account need distinct `appId`s).
- [ ] Changesets: patch for `@beesolve/analytics-dashboard`, `@beesolve/dmarc-dashboard`, `@beesolve/email-service-dashboard` saying they now depend on `@beesolve/auth-service` 3 and the passed `AuthGateway` needs `appId`. `@beesolve/client-errors` is `0.x` and unreleased: add the note to its existing `.changeset/client-errors.md` only if it is still unreleased, else a patch changeset. `@beesolve/dashboard-kit` is private: no changeset.
- [ ] Confirm `packages/samples` already passes `appId` on every gateway (`grep -n "appId" packages/samples/*/stack.ts`) and type-checks.

**Files:** the test, README and getting-started files listed above, `.changeset/*.md`

**Acceptance criteria:** all three check gates pass; `cd packages/samples && bun run type-check` passes.

---

### Task 4: Verify

- [ ] `bun run build` at the root, then rebuild the dashboards (`cd packages/<p> && bun build.ts && bun run build`) because the root build wipes every `dist`.
- [ ] Synth the samples (`cd packages/samples && bun run cdk synth SamplesClientErrors SamplesClientErrorsDashboard`) and check the `EVENT_SOURCE` env and the rule `source` match per stack.
- [ ] Optional, with the user's go-ahead: deploy both client-errors sample stacks to shared-dev and confirm one sign-in sends one e-mail.

**Acceptance criteria:** synth succeeds; each sample stack's rule source equals its own `EVENT_SOURCE`.

---

## Future Work (out of scope)

- Detecting duplicate `appId`s across stacks (would need an SSM or account-level registry).
- Moving `@beesolve/auth-service` from `dependencies` to `peerDependencies` in the dashboards, so the consumer's `AuthGateway` version and the dashboard's always match.
