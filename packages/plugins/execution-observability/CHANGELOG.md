# @xpert-ai/plugin-execution-observability

## 0.1.3

### Patch Changes

- be1e300: Complete Hugeicons Free Stroke Rounded migration across Cloud business pages, dynamic navigation, shared Formly controls, file-type glyphs, Desktop, shared React controls and built-in remote views. Preserve icon direction, loading/selection/copy feedback, inherited foreground and accessible labels. Keep brand/plugin assets, avatars, specialized diagrams and ChatKit-JS unchanged, with legacy caller-provided icon interfaces still supported.
- Updated dependencies [3693b29]
- Updated dependencies [5088357]
- Updated dependencies [2d92230]
  - @xpert-ai/contracts@3.43.1
  - @xpert-ai/plugin-sdk@3.43.1

## 0.1.2

### Patch Changes

- 0b5df06: Recover attributable execution activity from persisted tool, reply and checkpoint timestamps. Apply the same observed time window to execution lists, pagination, groups and summaries, preserving unknown endpoints and stored execution statuses. Show record counts with detail navigation and locate records at their real timeline positions.

  Batch checkpoint ownership and message ancestry checks, and reuse prepared activity facts within list, conversation and anomaly requests to avoid repeated evidence reads.

- Updated dependencies [3556a2f]
- Updated dependencies [e82a6fa]
- Updated dependencies [33d8f2c]
- Updated dependencies [b6a7e1e]
- Updated dependencies [e82a6fa]
- Updated dependencies [fd30d53]
- Updated dependencies [e4673a3]
- Updated dependencies [3b5785c]
  - @xpert-ai/plugin-sdk@3.43.0
  - @xpert-ai/contracts@3.43.0

## 0.1.1

### Patch Changes

- 782db84: Expose scoped execution activity timestamps and a separate inactivity assessment without rewriting execution status. Record tool admission and captured reply-event times in existing receipts and display snapshot JSON. Assess 15 minutes without activity events as no recent activity; new replies/events update the display and preserve one continuous execution span. Share semantic state colors and keep unavailable timestamps explicit.
- 782db84: Assess execution activity at sampling time independently of the timeline cutoff, preserving completed intervals and recovery after new activity. Batch scoped receipt and ancestry aggregation to avoid repeated scans, and open unlinked records by execution ID without broadening their query scope.
- 782db84: Simplify Execution Overview with one status-count row, compact Assistant and conversation rows, and unobtrusive controls. Remove default explanatory paragraphs and decorative badges; keep observation rules and usage definitions available on demand. Preserve inactivity assessment, navigation, input validation and accessible labels.

  On older hosts without activity assessments, withhold the overall overlap curve and peak when unverified running records contribute; do not imply continuous execution or a zero overlap count.

  Remove persistent status-bar borders and separate failure-cross markers. Keep keyboard focus indicators; open scoped record dialogs directly from Assistant and conversation bars, and details from individual execution bars.

  Require the current activity observation response for timeline rows and render supplied status summaries directly. Do not issue compatibility reads for older hosts or infer missing activity timestamps.

- 782db84: Preserve saved execution overview pagination across host initialization defaults. Use readable time presets and an actionable custom range selector. Clarify organization scope, Assistant group counts, lifecycle overlap and cumulative usage coverage without changing platform records or aggregation.
- Updated dependencies [67da3df]
- Updated dependencies [782db84]
- Updated dependencies [782db84]
- Updated dependencies [67da3df]
  - @xpert-ai/contracts@3.42.0
  - @xpert-ai/plugin-sdk@3.42.0
