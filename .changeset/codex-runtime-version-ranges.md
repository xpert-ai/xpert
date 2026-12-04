---
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/cli-model-profiles': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Use one bounded SemVer matcher for Runtime and CLI profile compatibility, preserving exact installation and policy pins. Reject unbounded or invalid alternatives and retain explicit prerelease admission. Qualify the Codex 0.174 patch line alongside exact 0.159.2 compatibility.
