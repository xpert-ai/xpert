---
'@xpert-ai/server-ai': minor
'@xpert-ai/xpert-api': patch
'@xpert-ai/nsjail-runner': patch
---

Connect existing sandbox environments after host process loss without creating or replaying them. Preserve tenant, environment and conversation cache identity and restore workspace and storage-policy adapters. Older providers remain cache-only when they do not implement passive discovery.

Wire the NsJail host to explicit process startup and bounded process-private files. Check Runner capabilities, validate attachment ownership and file responses, preserve create-only/CAS writes, and keep log reads, cancellation and private-file operations out of runtime recreation. Enforced storage budgets continue to reject unsupported unbounded sessions and private-file writes.

Return a stable private_attachment_unavailable error code from the Runner. Treat release as idempotent only for confirmed absence of the original runtime or attachment; preserve unrelated 404, authorization and transport failures. Account, Coding and workflow logic remain outside this adapter.
