---
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/server-common': patch
'@xpert-ai/server-config': patch
'@xpert-ai/plugin-sdk': patch
'@xpert-ai/nsjail-runner': patch
---

Default account storage quotas to observation mode (`XPERT_STORAGE_QUOTA_MODE=observe`); retain explicit `enforce` mode, authorization, run concurrency admission, and temporary-space limits.

On compatible NsJail runners, execute generated file helpers without a whole-workspace quota snapshot in observe mode. Coordinate mutations with the host file API through a filesystem lease, publish file contents atomically, and retain the original jail identity for uploads. Read-only helpers do not take the mutation lease. Arbitrary shell commands retain the bounded transaction and coordinate with file helpers; older runners retain their existing path. Mutating helpers enforce a 32 MiB per-file safety ceiling independently of account storage, and failed creates no longer fall back to replacing uploads.

Roll out the API/SDK and NsJail runner together to enable the independent file channel. This does not remove the legacy shell transaction's limits or make unsynchronized external filesystem writers transactional.
