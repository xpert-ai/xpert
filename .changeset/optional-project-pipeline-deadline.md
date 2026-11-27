---
'@xpert-ai/contracts': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Allow platform-managed project pipelines to omit the run timeout or specify any positive safe integer in minutes, including approval periods longer than 30 days. Bindings with an explicit timeout retain their original deadline.

Make the maximum number of business rounds optional. An omitted ceiling allows additional rounds and subsequent runs on the same instance. Explicit ceilings still apply cumulatively.
