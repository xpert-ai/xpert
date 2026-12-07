---
'@xpert-ai/xpert-api': patch
---

Bound checkpoint retention transactions by stored checkpoint and pending-write payload size. Retry statement timeouts with smaller batches only after rollback succeeds, while preserving retention settings, reference protection, and existing per-run limits.
