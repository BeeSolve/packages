# ADR-001: Why dashboard-kit Exists

## Status

Accepted

## Context

`@beesolve/analytics-dashboard`, `@beesolve/dmarc-dashboard` and
`@beesolve/email-service-dashboard` are standalone SvelteKit apps on `kit-on-lambda`. They were
copied from each other and are now largely identical:

- `themeSwitcher.svelte`, `versionFooter.svelte`, `authConsumer.ts`, the sign-in, verify and setup
  pages are byte-identical in all three.
- `Users`, `Setup`, `vite.config.ts` and the users remote functions differ only by an optional
  `domains` field, `Setup.get()` versus `Setup.isComplete()` and two CSP directives.
- Each `cdk.ts` repeats the same auth wiring (authorized origin, ensure-cookie function, `/auth/*`
  behavior, auth event consumer, users table).
- Each declares its own `@drop-in/graffiti` dependency, so upgrading the design system means
  editing and verifying three apps.

A fourth dashboard (`@beesolve/client-errors`) would add a fourth copy.

## Decision

Create a private package, `@beesolve/dashboard-kit`, that owns everything the dashboards share:
the graffiti dependency, the Vite config, Svelte components, server classes (`Users`, `Setup`,
HTTP error mapping, access checks), remote functions for users and setup, the auth consumer Lambda
entry and CDK helpers.

Boundaries:

- It contains only code that already exists in at least two dashboards, or is generic and needed
  by a new one.
- Dashboard-specific components and services (calendars, period pickers, domain access checks,
  content tables) stay in their dashboard.
- It is never published and has no changeset.

## Rationale

### 1. One place to upgrade graffiti

The kit is the only package that lists `@drop-in/graffiti`. Upgrading is one version bump and a
rebuild of every dashboard.

### 2. Fixes land once

A bug in the setup claim flow or the users pages was previously fixed in three places, and the
copies had already drifted (for example `httpErrors.ts` and the users list actions).

### 3. A new dashboard is mostly wiring

The kit reduces a new dashboard to route stubs, its own services and its own `cdk.ts`.

## Consequences

- Dashboards depend on the kit as a `workspace:^` devDependency and must be rebuilt when it changes.
- Behavior shared through the kit must work for all dashboards, so variation is expressed through
  props (`withDomains`, `basePath`, `backHref`) or through optional members of `App.Locals`.
- Kit code is type-checked in each dashboard's context, so it relies only on what `DashboardLocals`
  declares.

## Alternatives Considered

### Keep copying between dashboards

Rejected: the copies already drift and each graffiti upgrade touches every dashboard.

### Publish a shared library

Rejected, see ADR-002.
