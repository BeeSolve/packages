# Maintaining dashboard-kit

## Add a dashboard

1. Add `"@beesolve/dashboard-kit": "workspace:^"` to the dashboard's `devDependencies` and remove
   `@drop-in/graffiti`. Run `bun install`.
2. `vite.config.ts`:

   ```ts
   import { dashboardViteConfig } from "@beesolve/dashboard-kit/vite";

   import packageJson from "./package.json" with { type: "json" };

   export default dashboardViteConfig({
     adapterOut: "dist/build",
     appVersion: packageJson.version,
   });
   ```

   The CSP is kit-on-lambda `strictCsp()` with `self` for `frame-src`, `media-src`,
   `worker-src` and `manifest-src`. Pass `csp` to add sources per directive (for example
   `{ "img-src": ["blob:"] }`). `unsafe-*` sources and `*` throw.

3. `App.Locals` must be assignable to `DashboardLocals` (`@beesolve/dashboard-kit/server/access`):
   `brand`, `session`, `user`, and `services.users`, `setup`, `authClient`, `email`. Add
   `services.domains` only when users are scoped to domains. Create the services once in
   `hooks.server.ts` and set `event.locals.brand`.
4. Routes are thin stubs that render a kit component or call a kit load function:
   - `sign-in/+page.svelte` renders `components/signIn.svelte`
   - `sign-in/verify/+page.svelte` renders `components/signInVerify.svelte`, and its `+page.ts`
     returns `signInVerifyLoad(event)` from `server/loads`
   - `sign-in/+layout.server.ts` calls `signInLayoutLoad(event)`
   - `setup/+page.svelte` renders `components/setup.svelte`, and its `+page.server.ts` calls
     `setupPageLoad(event)`
   - `users`, `users/invite` and `users/[email]/edit` render `usersList`, `userInvite` and
     `userEdit` (props: `withDomains`, `basePath`, `backHref`, `backLabel`)
   - the root layout renders `components/appShell.svelte` with `brand`, `links` and `user`
5. `build.ts` bundles `@beesolve/dashboard-kit/authConsumer` with `esmBuild` into
   `dist/authConsumer`.
6. `cdk.ts` uses the helpers from `@beesolve/dashboard-kit/cdk` inside the existing construct ids. `authorizedDashboardOrigin` also adds an `OriginToken` secret to the handler, sets `ORIGIN_TOKEN` and sends `x-origin-token` from CloudFront, so the handler answers `403` to direct `execute-api` calls.
   Compare synthesized templates before and after: a changed logical id means a resource
   replacement.

## Upgrade graffiti

1. Change the version of `@drop-in/graffiti` in `packages/dashboard-kit/package.json`.
2. Run `bun install`.
3. Build every dashboard (`bun run build`) and look at each one in `vite dev`, in light and dark.

Graffiti is a dependency of the kit only, so this is the single place to change. No dashboard
and no sample lists it; `packages/samples` imports it through `@beesolve/dashboard-kit/graffiti`.
`tests/graffiti-single-source.test.ts`
fails when a dashboard lists `@drop-in/graffiti` or when anything other than the kit's
`graffiti.ts` imports it.

`dashboardViteConfig` sets `ssr.noExternal: ["@drop-in/graffiti"]`. Graffiti is imported through
the kit, and no dashboard lists it as a dependency. Vite must bundle it into the SSR output, so
its CSS goes through the app's own CSS pipeline (the pinned lightningcss targets) and no runtime
import of the package remains in the Lambda, where the kit's `node_modules` do not exist.

Graffiti ships no type declarations. `src/ambient.d.ts` declares the module.

## Rules for new kit code

- Add something only when two dashboards need it, or a new dashboard needs it and it is generic.
- Remote functions read `getRequestEvent().locals` and never `event.url`.
- Every `.svelte` file has a `<script lang="ts">` block.
- Do not import from a dashboard.
