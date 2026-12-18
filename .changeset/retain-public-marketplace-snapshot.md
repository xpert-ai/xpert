---
'@xpert-ai/xpert-api': patch
'@xpert-ai/server-core': patch
---

Restore the last successful public plugin catalog from PostgreSQL when Redis loses its snapshot or becomes unavailable. Run the normal API schema sync before rollout. The first successful public fetch populates the new table.
