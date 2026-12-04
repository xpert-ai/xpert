---
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
---

Resolve the Assistant template module's circular skill repository dependency lazily so module initialization works when either module loads first. Cover both load orders and template skill synchronization dependency injection.

Align the skill package name type with its shared contract and infer template bundle update payloads from their actual fields, avoiding excessive TypeORM type expansion while retaining the existing authorized update path and database schema.
