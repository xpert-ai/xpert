---
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Add optional passive admission inspection for invocations without a startup receipt. Authorize the original target and resolve the pinned provider; inspect only when no handle or reported outcome exists and the startup lease is absent or expired. The inspection context exposes identity and capability availability without launch or checkpoint authority.

Accept only invocation-bound provider evidence of failed or cancelled admission, including the original attempt target for version 2 completion. Save against the exact inspected revision so a concurrent checkpoint or lease renewal invalidates stale proof. Providers without proof retain the existing unresolved behavior; no task replay, storage schema or HTTP API is added.
