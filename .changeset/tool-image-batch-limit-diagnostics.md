---
'@xpert-ai/xpert-api': patch
'@xpert-ai/server-ai': patch
---

Report the existing per-model-step image limit when a single tool returns too many valid image references, instead of incorrectly reporting that the images are unavailable. Keep strict reference validation, aggregate image limits across parallel tool results, and reject oversized batches before loading artifact records or image bytes.
