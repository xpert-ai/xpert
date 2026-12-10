# @xpert-ai/plugin-execution-observability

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
