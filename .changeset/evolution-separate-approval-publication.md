---
'@xpert-ai/contracts': minor
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Respect provider-declared separate approval and publication in Evolution review forms and change details. Approval records the decision without publishing; authorized users publish or retry afterward without approving again. Preserve existing combined version-write actions and staged-release packaging.

Expose the typed UI policy and localized guidance, with neutral fallback text when the provider supplies no guidance. Keep provider presentation failures from triggering automatic publication, and retain server-side authorization and release checks.
