---
'@xpert-ai/contracts': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-ui': patch
---

Add an EmbeddingMigration notice and save confirmation to knowledgebase model settings when the model name changes. Provider-only changes persist the selected connection and reuse the existing index, with a dimension compatibility check. Keep saved migration targets out of unrelated settings updates and preserve the existing rebuild status and retry flow.
