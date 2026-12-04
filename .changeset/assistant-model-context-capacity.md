---
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
---

Resolve Assistant context capacity from configured model metadata when it is not explicitly set on the Assistant. Reuse runtime capacity precedence without creating a model client or modifying published configuration, and expose the result consistently in Assistant detail and search responses.
