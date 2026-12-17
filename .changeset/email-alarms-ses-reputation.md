---
"@beesolve/cdk-email-alarms": minor
---

Add `reportSesReputation()`, which alarms on the account-level SES `Reputation.BounceRate` (default 3%) and `Reputation.ComplaintRate` (default 0.05%) metrics and notifies through the shared SNS topic. The defaults are below the 5% and 0.1% at which SES puts an account under review.
