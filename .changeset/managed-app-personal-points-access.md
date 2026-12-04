---
'@xpert-ai/xpert-api': patch
'@xpert-ai/server-ai': patch
---

Allow managed application provisioning when an account has no active tenant membership but the membership access service grants personal-points access. Continue checking the beneficiary's access and configured model permissions before each application is initialized or updated.

Allow authorized model-policy adoption for personal-points accounts when the active tenant default plan matches and the personal balance is positive. Use the existing transaction and preserve expired membership history, period snapshots, dates, and balances without issuing a new allowance.
