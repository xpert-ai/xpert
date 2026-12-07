---
'@xpert-ai/contracts': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/plugin-execution-observability': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Assess execution activity at sampling time independently of the timeline cutoff, preserving completed intervals and recovery after new activity. Batch scoped receipt and ancestry aggregation to avoid repeated scans, and open legacy orphan records by execution ID without broadening their query scope.
