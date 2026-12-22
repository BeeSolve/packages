---
"@beesolve/auth-service": minor
---

Add `isCookielessNavigation` and `sessionRecoveryResponse` to `@beesolve/auth-service/sveltekit`. WebKit can send a top-level navigation without the `SameSite=Strict` session cookie although the user is signed in (a restored tab after the browser was closed, or a back navigation). A guard that redirects to sign-in on such a request signs the user out visibly. Returning `sessionRecoveryResponse()` for it makes the browser re-request the same URL from a page of the site, which carries the cookie. The cookie stays `Strict`. See ADR-018 and the security how-to.
