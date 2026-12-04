---
'@xpert-ai/server-ai': minor
'@xpert-ai/contracts': minor
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Submit skill candidates and feedback links atomically before dispatching Evolution evaluation. Execute immutable skill packages through the sandbox job contract under the independent evaluator's current identity, keeping expected answers private. Separate review and publication authority and publish only approved GitHub or Gitea packages whose merged bytes match the evaluated candidate, with idempotent receipts and explicit Project adoption.
