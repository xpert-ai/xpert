---
'@xpert-ai/xpert-api': patch
'@xpert-ai/server-ai': patch
---

Preserve inherited Agent models during Assistant creation and import so later Assistant model changes take effect. Configure ClawXpert and its derived Bosi template to propagate terminal model retry failures through the existing execution and message error path.
