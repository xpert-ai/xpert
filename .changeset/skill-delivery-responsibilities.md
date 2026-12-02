---
'@xpert-ai/server-ai': minor
'@xpert-ai/xpert-api': patch
---

Resolve skill delivery responsibilities from canonical reviewers and the feedback submitter. Distinguish missing configuration from unavailable accounts, and allow authorized managers to assign separate review/publication owners for the current round or maintain the skill's reviewer list.

Persist revision-checked, idempotent assignment changes with audit evidence. Recheck active human membership, independent-review eligibility and linked assignments when approving or publishing, without changing candidate versions or executing delivery work during configuration.
