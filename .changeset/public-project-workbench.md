---
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
'@xpert-ai/contracts': patch
'@xpert-ai/plugin-sdk': patch
'@xpert-ai/server-core': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/desktop': patch
---

Let project owners share a read-only workbench through an assistant link. A
workbench-only assistant requires sign-in for chat, even without a project in
the URL. Project display sessions grant access only to approved views of the
selected project, including authorized PDF previews. Conversation history and
execution summaries require separate opt-in. Visibility settings reject stale edits.
