---
'@xpert-ai/contracts': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Allow tools to declare localized action titles derived from participant-visible input. Retain the title across events for the same execution and tool call, including events with image attachments. Preserve existing title fallbacks when no valid action title is available; optional display callbacks do not grant access to private tool data or interrupt execution.
