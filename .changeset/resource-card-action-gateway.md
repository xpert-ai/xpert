---
'@xpert-ai/contracts': minor
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/server-ai': minor
'@xpert-ai/xpert-api': minor
'@xpert-ai/xpert-ui': minor
---

Add a dedicated ResourceCard Action Gateway and plugin handler registry. Resolve persisted personal and group cards before executing declarations, protect human review confirmation with single-use grants, and persist encrypted, idempotent receipts. Remove the group-specific card routes. Widget actions and Workbench view actions keep separate boundaries.

Roll out the matching ChatKit types, UI and client SDK together. Run the schema gate before enabling the API. Deploy action providers only after the new host is active.
