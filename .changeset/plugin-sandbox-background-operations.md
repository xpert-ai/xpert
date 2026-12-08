---
'@xpert-ai/server-ai': minor
'@xpert-ai/contracts': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Add trusted installed-plugin background operations using existing sandbox managed services. Revalidate user and installation ownership, preserve original process receipts, atomically claim each launch before checkpointing, and reconnect for observation and cancellation without replay. Private files remain an independent optional provider capability.

Allow managed-service conversation references to be null for independent operations; preserve ordinary conversation behavior and reject absent conversation parameters before ORM access. The existing ordinary-table synchronization relaxes the constraint without changing ownership or conversation cascades.

Isolate plugin-operation workspaces, apply user storage budgets, and block anonymous access to the new subtree, including symlink targets. Account storage, login protocols and Coding business logic remain in plugins.
