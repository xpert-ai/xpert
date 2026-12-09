---
'@xpert-ai/contracts': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/plugin-execution-observability': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Expose scoped execution activity timestamps and a separate inactivity assessment without rewriting execution status. Record tool admission and captured reply-event times in existing receipts and display snapshot JSON. Assess 15 minutes without activity events as no recent activity; new replies/events update the display and preserve one continuous execution span. Share semantic state colors and keep unavailable timestamps explicit.
