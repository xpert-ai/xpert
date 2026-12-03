---
'@xpert-ai/xpert-api': patch
'@xpert-ai/server-ai': patch
---

Add an operator endpoint to migrate managed knowledgebase embedding models using the deployed platform configuration and the beneficiary's current permissions. Require completed index promotion before adopting the new platform definition, and resume failed rebuilds only for the same pending target.

Save knowledgebase settings after resource and domain authorization without requiring an additional authoring workspace grant.

Select the exact configured embedding target, resolve shared libraries through persisted bindings to their owning installation, and validate the full deduplicated plan before starting rebuilds. Skip disabled applications and never-attempted first installations, retain recovery checks for incomplete attempts, and check retained indices when an installed application is re-enabled.
