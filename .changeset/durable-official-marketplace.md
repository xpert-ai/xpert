---
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
'@xpert-ai/server-common': patch
'@xpert-ai/server-config': patch
'@xpert-ai/server-core': patch
---

Share a durable official plugin catalog between public and management marketplace views, refresh it every ten minutes, and retain the last successful snapshot during upstream failures. Keep tenant metadata private, add bounded public-page recovery, and resume manual refresh coordination after a completed owner releases its lease.

Run the normal API schema-sync step before serving traffic to create the global marketplace snapshot table. The new snapshot requires one successful initial fetch; existing tenant snapshots are not promoted into public data.
