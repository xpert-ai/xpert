---
'@xpert-ai/xpert-api': patch
'@xpert-ai/server-ai': patch
---

Keep Assistant and Project files in their authorized volumes when selecting a runtime. Use the same backend acquisition path for runtime reuse, with template initialization and provider-specific path mapping independent of desktop availability.

Extract invocation workspace preparation into a focused function and forward explicit environment identity to the sandbox provider.

Keep independent file deliveries from a single tool call as separate receipts. Repeated delivery keys update the same receipt, and existing callers retain their original receipt identities.
