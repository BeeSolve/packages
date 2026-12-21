# Dashboards: strict CSP and shell alignment

## Status: Complete

## Problem Statement

The four dashboards built on `@beesolve/dashboard-kit` (`@beesolve/dmarc-dashboard` 1.4.0, `@beesolve/email-service-dashboard` 1.4.0, `@beesolve/analytics-dashboard` 1.2.2, `@beesolve/client-errors` 0.0.0) run on kit-on-lambda but build their own CSP in `dashboard-kit/src/vite.ts` (`dashboardCsp`). It allows `style-src-attr 'unsafe-inline'`, the email dashboard adds `style-src 'unsafe-inline'` and `img-src https:`, and `frame-ancestors 'none'` only reaches the browser through the `<meta>` tag, where browsers ignore it. kit-on-lambda ships `strictCsp()` (`kit-on-lambda/csp`) with a build-time verifier and the header-only directives for CloudFront.

An app that copied the kit shell found bugs in it: the global `a:visited` rule colors visited links that are styled as buttons ("Load more" in dmarc and email dashboards turns primary blue), and `appShell.svelte` uses `{@const}` and `class:`, deprecated in current Svelte.

Goal: one strict CSP for all dashboards through the kit, no inline style attributes, `frame-ancestors` as a real header, and the kit shell with those bugs fixed.

## Architecture / Approach

### Inventory (32 inline `style` attributes)

| Kind                                                                              | Where                                     | Conversion                                                                                                                                       |
| --------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `<div style="display: contents">`                                                 | `app.html` of all four                    | `class="contents"`, rule in a kit stylesheet                                                                                                     |
| Static custom properties (`--min-card-width`, `--gap`, `--tab-count`, `--anchor`) | summary cards, toolbars, tabs in all four | a class in the component `<style>`                                                                                                               |
| Tab index `--n`                                                                   | dmarc domain page, client-errors home     | `details:nth-of-type(n)` rules in the component `<style>`                                                                                        |
| Status tag color                                                                  | `client-errors/statusTag.svelte`          | one class per status (`.tag.status-new { --tag-color: var(--error) }`)                                                                           |
| Bar sizes (`width: {pct}%`, `height: {pct}%`)                                     | dmarc stats, analytics home and watch     | SVG `<rect>` with `width`/`height` attributes: rendered on the server, no style attribute                                                        |
| Per-instance anchors (`anchor-name`, `position-anchor`)                           | `analytics-dashboard/tooltip.svelte`      | set through CSSOM (`element.style.setProperty`) in a Svelte attachment. CSP allows CSSOM. The tooltip is interactive only after hydration anyway |

### Email preview

`requestModal.svelte` renders the stored email HTML in `<iframe sandbox srcdoc>`. A `srcdoc` document inherits the page CSP, so a strict `style-src` blocks the email's inline styles. That is why the email dashboard relaxes `style-src` and `img-src` for the whole app today.

New: a server route `/messages/[messageId]/preview` returns the email HTML with its own response CSP: `default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'; sandbox`. The iframe uses `src` instead of `srcdoc` and keeps `sandbox=""`. The route checks the session like the message page. The app CSP gains `frame-src 'self'` and loses both relaxations.

### Kit

- `dashboardViteConfig` takes `csp` as `strictCsp` sources (`{ "img-src": [...] }`) instead of whole directives and passes `strictCsp({ sources }).csp` to SvelteKit. The exported `dashboardCsp` is removed (kit is private, only the four dashboards call it).
- `dashboard-kit/src/app.css`: `.contents { display: contents }` and the `#svelte-announcer` visually-hidden rule (SvelteKit sets that one with an inline style, the strict policy blocks it). Imported by `graffiti.ts`, so every dashboard gets it.
- `dashboard-kit/src/cdk.ts`: `dashboardResponseHeadersPolicy({ scope, id })` returns a `ResponseHeadersPolicy` with `strictCsp().headers.securityHeadersBehavior`. Each dashboard construct uses it when `responseHeadersPolicy` is not passed. Note the CloudFront quota of 20 custom response headers policies per account: four dashboards plus the samples fit, but consumers who deploy many stacks into one account should pass a shared policy.
- `appShell.svelte`: `a:visited:where(:not(.button))`, `{@const}` and `class:` replaced.

### Key Design Decisions

- SVG for bars instead of an attachment: the value is in the server-rendered HTML, so there is no layout jump before hydration.
- A preview route instead of keeping `unsafe-inline` for the whole app: only the email document needs it, and the `sandbox` CSP directive keeps it isolated even when opened directly.
- No generic "style props" helper: each conversion is local and short.

## Execution Instructions

**Check gates** (run after every task):

1. `bun run check`
2. `bun run type-check`
3. `bun test`
4. `vite build` of each changed dashboard: with `strictCsp` the kit-on-lambda verifier fails the build on any remaining inline style, handler or unsafe source

**Verification on shared-dev:** deploy `SamplesClientErrors`/`SamplesClientErrorsDashboard`, `SamplesAnalytics` and `SamplesDmarcReports` (dmarc dashboard) and check each page in Chrome for CSP console errors in light and dark mode. The email dashboard has no sample stack; check its build and the preview route response headers locally.

## Tasks

### Task 1: Kit CSP, stylesheet and shell

- [x] `dashboard-kit/src/vite.ts`: `strictCsp` with sources, remove `dashboardCsp`
- [x] `dashboard-kit/src/app.css` imported from `graffiti.ts`
- [x] `dashboard-kit/src/cdk.ts`: `dashboardResponseHeadersPolicy`
- [x] `appShell.svelte` fixes

### Task 2: dmarc-dashboard

- [x] `app.html` wrapper class, summary cards, tabs, domain actions anchor, stats bars as SVG
- [x] default response headers policy in `cdk.ts`
- [x] changeset (minor: `frame-ancestors` and the strict CSP are new behavior)

### Task 3: email-service-dashboard

- [x] preview route and iframe `src`, drop the CSP relaxations
- [x] `app.html`, toolbars, summary cards
- [x] default response headers policy, changeset (minor)

### Task 4: analytics-dashboard

- [x] tooltip anchors through an attachment, bars as SVG, summary cards, `app.html`
- [x] default response headers policy, changeset (minor)

### Task 5: client-errors

- [x] status tag classes, tabs, cards, `app.html`
- [x] default response headers policy, changeset (minor, package is 0.x)

### Task 6: Deploy the samples and check in the browser

- [x] shared-dev deploys, console check per page, light and dark

## Outcome

Tasks 1 to 5 shipped in #180 (dashboards on kit-on-lambda `^2.4.3`). Follow-up decisions:

- `strictCsp()` sets no `default-src`, so `frame-src`, `media-src`, `worker-src` and `manifest-src` were unrestricted. A private `dashboardCsp()` in `dashboard-kit/src/vite.ts` adds `self` for them and merges the dashboard's own sources (patch changeset for the four dashboards). Tests assert the directives SvelteKit receives.
- `frame-ancestors` is `'self'` (kit-on-lambda default), not `'none'` as in the old `<meta>` policy. A `frameAncestors` option and `default-src 'self'` in `strictCsp()` are a kit-on-lambda change.
- Task 6: checked on shared-dev with the sample dashboard stacks (response headers, console, light and dark).

## Future Work (out of scope)

- Publishing `dashboard-kit` so apps outside this repo can use it instead of copies
