---
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Add an optional assistantId filter to ProjectAccessApi.listReadable. Apply existing actor access and Assistant binding policies in bulk while preserving unfiltered and archived-project behavior.

Reduce Workbench loading time with deduplicated Assistant requests, smaller published Assistant queries and batched project authorization.
