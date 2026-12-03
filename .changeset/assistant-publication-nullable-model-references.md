---
'@xpert-ai/xpert-api': patch
'@xpert-ai/server-ai': patch
---

Compare prepared and published Assistant graphs consistently when persistence materializes a missing model reference as null, including graphs that mix existing and newly configured Agent models. Save a separate publication comparison hash before mutations while preserving exact draft and state fingerprints for concurrency checks and durable recovery.

Resume confirmed publications without creating another version, retain legacy checkpoint comparisons, and refuse recovery when an old checkpoint cannot prove the published state matches its prepared release.
