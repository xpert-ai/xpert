---
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Expose the host View key and debug context to remote components. Reinitialize retained Workbench frames after a scope change so they resume requests against the new context. Preserve the existing complete initial-query validation and once-per-context initialization semantics, so language and theme updates do not overwrite user-edited queries; retain stale-response rejection, pinned-request invalidation and connection cleanup.
