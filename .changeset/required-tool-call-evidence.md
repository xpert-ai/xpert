---
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
---

When a model invocation explicitly requires a tool call, reject missing, malformed or unselected calls, including mismatches with a named tool. Resolve both LangChain and native function tool names consistently. Keep static default responses from satisfying that requirement; retries and model fallbacks retain the selected tools and their requirements. Preserve caller-controlled streaming visibility and ordinary automatic tool selection. This validates returned tool calls, not successful execution or business outcomes.
