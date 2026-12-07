---
'@xpert-ai/contracts': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/plugin-execution-observability': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Expose scoped execution activity timestamps and a separate inactivity assessment without rewriting execution status. Record tool admission and process-owner renewal times using the existing receipts and lease metadata. Stop stale/unknown executions from appearing as indefinitely running in overview counts, aggregate timelines and details, with a shared 15-minute inactivity policy, automatic reassessment on renewed activity, and semantic state colors.
