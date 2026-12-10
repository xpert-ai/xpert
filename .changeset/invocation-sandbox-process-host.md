---
'@xpert-ai/server-ai': minor
'@xpert-ai/xpert-api': patch
---

Wire invocation-scoped sandbox process and file access through the runtime factory. Revalidate the persisted caller, enabled workspace binding, execution identity and Project access for each operation; keep credentials transient and require explicit sandbox deployment for preparation and first launch.

Reserve a process before checkpointing and launching it once. Repeated starts observe the original reservation, and observation, cancellation and file access never create a replacement environment or require the latest launch deployment. Enforce bounded commands and files, receipt ownership, safe relative paths and Project file compare-and-swap writes.

Sandbox declarations no longer allocate a host process workspace. This change adds no account storage, plugin-specific behavior or database schema changes; independent plugin background operations are separate.
