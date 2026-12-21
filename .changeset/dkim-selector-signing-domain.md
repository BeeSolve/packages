---
"@beesolve/dmarc-consumer": patch
"@beesolve/dmarc-dashboard": patch
---

Only record DKIM selectors of signatures made by the report's domain. Reports also list signatures by other domains (for example the extra `amazonses.com` signature SES adds), and checking those selectors under the report's domain produced a false "DKIM selector is not published" warning.

The IP backfill ("Refresh IP details") now also rebuilds a domain's stored selectors from its reports, which removes selectors recorded before this fix. Run it, then "Refresh DNS", to clear an existing false warning.
