---
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
---

Load Coding Project through explicit plugin installation instead of bundling and registering it by default. Preserve its package identity and saved configuration; deployments using Coding Project must install the external plugin before upgrading.

Apply Project task skill prerequisites by implementation purpose across Runtime Providers, and distinguish implementation capability failures from unsupported review modes in recoverable tool results.
