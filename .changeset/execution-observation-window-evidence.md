---
'@xpert-ai/server-ai': patch
'@xpert-ai/plugin-execution-observability': patch
'@xpert-ai/xpert-api': patch
---

Recover attributable execution activity from persisted tool, reply and checkpoint timestamps. Apply the same observed time window to execution lists, pagination, groups and summaries, preserving unknown endpoints and stored execution statuses. Show record counts with detail navigation and locate records at their real timeline positions.

Batch checkpoint ownership and message ancestry checks, and reuse prepared activity facts within list, conversation and anomaly requests to avoid repeated evidence reads.
