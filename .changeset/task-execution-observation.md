---
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
---

Keep uncertain cancellation observations visible without clearing the original host's stop intent. Open task execution cards by their invocation identity even when no activity was recorded. Reject invalid pipeline snapshots with per-run diagnostics while preserving the rest of the task graph.
