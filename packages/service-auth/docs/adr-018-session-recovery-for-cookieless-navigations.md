# ADR-018: Recovering From Navigations That Arrive Without the Session Cookie

## Status

Accepted

## Context

`__Host-SID` is `SameSite=Strict`. WebKit sometimes sends a top-level navigation without a `Strict` cookie although the user is signed in: when a tab is restored and reloaded after the browser was closed, and on a history navigation back to the app. The request has `Sec-Fetch-Site: none` and no cookie, so `authorize` returns `invalid` ("Missing cookie header.") and an SSR guard redirects to the sign-in page. Typing the URL or any later reload sends the cookie again, which makes the failure look random. Android Chrome has been reported to drop the cookie when a tab is restored from recents.

Reproduced with Playwright: set a `Strict` cookie, navigate to another site, go back. WebKit requests the page with `Sec-Fetch-Site: none` and no cookie. Chromium and Firefox serve the page from history without a request. A navigation started by a page of the same origin carries the cookie in all three engines.

## Decision

1. Keep `SameSite=Strict`.
2. `@beesolve/auth-service/sveltekit` exports `isCookielessNavigation(request)` and `sessionRecoveryResponse()`.
3. `isCookielessNavigation` is true for a `GET` request with `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document` and `Sec-Fetch-Site` of `none` or `cross-site`.
4. `sessionRecoveryResponse` is a `200` HTML page with `Cache-Control: no-store`, a spinner, and `<meta http-equiv="refresh" content="0">`. A link to retry appears after 4 seconds. The styling is an inline `<style>`. A strict `style-src` can block it, and the page then shows an unstyled link and still refreshes, because a meta refresh is not restricted by CSP.
5. A guard returns it instead of redirecting when the session is not valid and `isCookielessNavigation` is true. The documented SvelteKit guard does this. The handles themselves do not, because only the app knows which paths are public.

## Rationale

### The refresh is a same-origin navigation

The meta refresh is started by a document of the site, so the browser attaches the `Strict` cookie. If the request after the refresh still has no session, its `Sec-Fetch-Site` is `same-origin`, the check is false and the guard redirects. At most one extra request is made, so no loop is possible.

### Why not `SameSite=Lax`

`Lax` would remove the cause, but it widens the cookie to every cross-site top-level `GET` for all users of the package. The recovery page costs one extra hop only for requests that arrive without a cookie.

## Consequences

- Signed-in users on WebKit are no longer sent to the sign-in page after a restart or a back navigation.
- A signed-out visitor who follows a link to a protected page takes one extra hop before the sign-in page.
- Browsers that send no `Sec-Fetch-*` headers get the plain redirect.
- Apps that do not use the helpers are unchanged.
