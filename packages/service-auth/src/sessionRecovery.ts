/**
 * True for a top-level `GET` document navigation that the browser did not start
 * from a page of this site (`Sec-Fetch-Site: none` or `cross-site`). Such a
 * request can arrive without the `SameSite=Strict` session cookie even though
 * the user is signed in. See ADR-018.
 */
export function isCookielessNavigation(request: Request): boolean {
  if (request.method !== "GET") return false;
  if (request.headers.get("sec-fetch-mode") !== "navigate") return false;
  if (request.headers.get("sec-fetch-dest") !== "document") return false;

  const site = request.headers.get("sec-fetch-site");

  return site === "none" || site === "cross-site";
}

/**
 * A `200` page that immediately re-requests the same URL with a meta refresh.
 * The refresh is started by a page of this site, so the browser sends the
 * `Strict` cookie. Never cached.
 */
export function sessionRecoveryResponse(): Response {
  return new Response(recoveryPage, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

// The inline <style> is progressive enhancement: a strict `style-src` may block it,
// and the page still refreshes and shows a readable link.
const recoveryPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0">
<title>Loading</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0;
    min-height: 100dvh;
    display: grid;
    place-items: center;
    align-content: center;
    gap: 1.5rem;
    font-family: system-ui, sans-serif;
    background: light-dark(#fff, #111);
    color: light-dark(#444, #bbb);
  }
  .spinner {
    width: 2rem;
    height: 2rem;
    border: 3px solid light-dark(#ddd, #333);
    border-top-color: light-dark(#444, #bbb);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  a {
    color: inherit;
    opacity: 0;
    animation: show 0.3s 4s forwards;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes show { to { opacity: 1; } }
</style>
</head>
<body>
<div class="spinner" role="status" aria-label="Loading"></div>
<a href="">Tap to continue if this page does not reload</a>
</body>
</html>`;
