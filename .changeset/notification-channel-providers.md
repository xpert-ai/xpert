---
'@xpert-ai/contracts': minor
'@xpert-ai/plugin-sdk': minor
---

Add independently registered notification channel providers with host-bound recipient access and portable configuration forms. Use versioned channel settings and channel-neutral decision evidence; retain transport ownership in plugins. Deploy the host, clients and provider plugins together and apply the notification provider migration before enabling workers. The new action callback capability is `platform.notifications.channel-decisions.v2`.

Reuse BaseStrategyRegistry for notification discovery and lifecycle, preserving package-independent channel IDs. Keep NamedProviderRegistry's owner-qualified naming contract unchanged.
