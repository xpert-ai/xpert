---
'@xpert-ai/xpert-api': patch
'@xpert-ai/server-ai': patch
---

Add an authorized file vector rebuild endpoint that preserves existing chunks and citation anchors. Scope new physical vector identifiers to their collection and reuse existing embedding metadata when rebuilding the same collection.

Distinguish missing Embedding configuration, internal indexing failures and model invocation failures. Classify model HTTP failures using structured status fields, without matching response text or vendor-specific messages, and return localized recovery messages without exposing upstream response bodies to application users. Unrecognized failures do not imply an account billing problem; explicit platform quota failures retain their existing classification.

Coordinate parsing, artifact replacement, indexing and deletion with a per-file PostgreSQL advisory lock across server processes. Conflicting operations return a structured conflict before model execution; different files remain concurrent. Keep the lock connection separate from the ORM pool, pass a live lease to nested indexing, and stop publishing after connection loss. Use stable collection/chunk metadata IDs with atomic upserts to make retries idempotent.
