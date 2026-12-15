---
'@xpert-ai/plugin-sdk': patch
'@xpert-ai/contracts': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-ui': patch
'@xpert-ai/xpert-api': patch
---

Expose the shared `ConnectorActionsApi` (`platform.connector.actions`) capability with `listActions`, `invoke`, and `forAssistant` so application plugins can invoke authorized shared connector actions without receiving plaintext credentials. Add provider-agnostic action error classification, binding identity checks, application-level shared connector setup, and shared connector credential form helpers.
