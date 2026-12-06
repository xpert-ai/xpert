---
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/cli-model-profiles': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Use one standard SemVer matcher for Runtime and CLI profile compatibility, preserving exact installation and policy pins. Accept minimum-only and wildcard ranges, reject malformed declarations, and retain explicit prerelease admission. Codex declares >=0.159.2 for Runtime execution, native authentication, background transport and chat bridging without an implicit upper bound.
