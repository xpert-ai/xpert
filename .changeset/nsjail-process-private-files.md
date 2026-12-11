---
'@xpert-ai/nsjail-runner': minor
---

Add process-bound private tmpfs attachments outside business workspaces, with a 64 MiB capacity and a 4 MiB file channel. Bind handles to the original environment generation and process, enforce bounded no-follow file access and compare-and-swap writes, seal attachments at startup, and require confirmed process-tree termination before collection or release.

Keep ordinary executions unchanged and advertise the optional processPrivateFiles capability. Include private-file unit checks in the Runner test command and real isolation, capacity, cancellation and generation-loss checks in image verification. Credentials and Coding-specific behavior remain owned by plugins.

Advertise processStartup separately and honor the explicit startupMode contract. Process launches preserve quick-exit results independently of attachments; ordinary services still require readiness. Reject contradictory process/readiness requests before reserving or claiming an attachment, and do not report a service that exits during the default readiness grace period as running.
