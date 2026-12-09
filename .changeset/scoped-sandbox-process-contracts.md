---
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Add sandbox deployment declarations, invocation-scoped process and file contracts, optional process-private attachments, scoped trusted-plugin operations and passive sandbox reconnection. Capability identity remains stable across SDK copies; older adapters without these optional capabilities remain unsupported rather than falling back to host execution.

These declarations require separately deployed host and sandbox implementations. They do not activate execution, change storage schemas or provide Coding-specific account behavior.
