---
'@xpert-ai/server-ai': minor
'@xpert-ai/contracts': minor
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Add immutable skill-package foundations: extract allowlisted runtime files from exact Git commits, verify file and package digests, and store snapshots under the current tenant and organization. Extend the existing skill-source provider contract with optional version-control operations, reusing its scoped registry and plugin lifecycle for skill evolution. Compose the GitHub transport into the existing GitHub source provider and add a Gitea source with self-hosted HTTP(S) configuration, discovery, installation, immutable reads, idempotent candidate/PR creation and merge verification; sources without the extension retain their discovery and installation behavior. Check capabilities before candidate writes, preserve ancestry and executable modes, and verify reviewed heads and merge provenance. Normalize legacy GitHub candidate receipts into repository-scoped change request references. Governance registration, publication and Project adoption are integrated in subsequent changes.
