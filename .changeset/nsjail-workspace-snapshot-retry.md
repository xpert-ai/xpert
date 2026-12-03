---
'@xpert-ai/nsjail-runner': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
---

Retry workspace manifest scans when concurrent file changes interrupt inspection. If all three scans encounter a change, JSON requests return HTTP 409 and active streams emit an error event with status 409. Both responses carry the code `workspace_snapshot_unstable`, which the API client preserves.
