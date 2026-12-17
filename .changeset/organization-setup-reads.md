---
'@xpert-ai/server-core': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
---

Reduce organization setup response sizes by omitting application screenshots. Validate saved progress against visible applications without loading marketplace data or checking plugin health. Completion still verifies plugin and application readiness.
