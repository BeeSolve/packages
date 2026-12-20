---
"@beesolve/cdk-constructs": minor
---

Add `StagedBucketDeployment`. It uploads files without deleting, lets a server that references them depend on the upload, and after the update checks the files against a synth-time manifest (size and MD5), deletes files that are in neither this nor the previous deployment, and invalidates the distribution.

`StaticWebsite` now deploys each content change as a release under `releases/<releaseId>/` and switches the distribution's origin path to it after the upload, so a deploy never serves a partly uploaded site. Releases older than the previous one are deleted after the switch. Each deploy with changed content now updates the distribution. Files at the bucket root from earlier versions are deleted by the second deploy with changed content after the upgrade.
