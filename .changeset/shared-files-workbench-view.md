---
'@xpert-ai/xpert-api': minor
'@xpert-ai/xpert-ui': minor
'@xpert-ai/server-ai': minor
'@xpert-ai/server-core': patch
'@xpert-ai/desktop': patch
---

Extract the ChatKit file browser into a platform-owned Workbench View shared by Project and Agent hosts. Replace duplicate project file panels with the iframe entry and retain domain authorization, bounded file transfer, managed project content, and extensible volume bindings. ChatKit source remains unchanged.

Unify Web project navigation around the shared Files view and four overview metrics: tasks, project experts, project conversations, and automations. Preserve existing asset records and legacy asset links through a redirect.
