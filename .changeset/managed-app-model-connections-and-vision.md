---
'@xpert-ai/contracts': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Allow managed applications to select an existing model connection explicitly and configure an Agent vision fallback independently of knowledge-resource parsing. Apply these bindings during installation and explicit platform model adoption, preserve configured instance fallbacks during template refresh, and route explicit image requirements to a capable configured fallback before retrying the primary model.
