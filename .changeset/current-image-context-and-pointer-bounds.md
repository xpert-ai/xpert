---
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
---

Add visible-content pointer bounds that exclude image padding and preserve normalized coordinate endpoints. Allow tool image consumers to pass the named option `includeRecentImages: false` to project only the current image round without rewriting stored messages. Keep recent-image comparison enabled when the option is omitted or true, and retain existing artifact authorization and validation.
