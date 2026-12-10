---
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Define explicit service and process startup modes for sandbox managed-service adapters. Keep service readiness as the default, and separate observable process termination from private file attachments. Process mode excludes port and log readiness conditions and requires a compatible host and Runner implementation.
