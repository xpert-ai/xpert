---
'@xpert-ai/contracts': minor
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/server-ai': minor
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Expose typed pipeline participants and business outcomes through the existing subject resolver. Keep historical responsibility facts distinct from current account metadata and hide configuration choices from read-only viewers.

Add a shared command for HTTP and Workbench responsibility updates, scoped to the authorized Project and current round. Domain adapters retain responsibility for eligibility, revisions, idempotency and audit records; configuring a participant does not execute work or grant approval.
