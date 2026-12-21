# @xpert-ai/shadcn-ui

## 0.3.0

### Minor Changes

- bbb1179: Show remaining usage in the sidebar, support membership purchases on Pro servers, and manage personal model provider connections in Desktop. View platform-managed plan connections, included models and their availability alongside personal connections. SchemaForm can retain or replace stored keys. Private connection edits keep saved keys on the server and require new keys when the destination changes.

## 0.2.5

### Patch Changes

- be1e300: Complete Hugeicons Free Stroke Rounded migration across Cloud business pages, dynamic navigation, shared Formly controls, file-type glyphs, Desktop, shared React controls and built-in remote views. Preserve icon direction, loading/selection/copy feedback, inherited foreground and accessible labels. Keep brand/plugin assets, avatars, specialized diagrams and ChatKit-JS unchanged, with legacy caller-provided icon interfaces still supported.

## 0.2.4

### Patch Changes

- 1825b0f: Distinguish implementation, review and rework attempts in Project task views, showing validated review verdicts separately from runtime success. Preserve shared toast styling when notifications customize their close-button accessibility text.

## 0.2.3

### Patch Changes

- 6f25697: Show Project task errors as dismissible bottom-right notifications with a refresh action. Repeated identical errors stay dismissed and no longer shift the task view layout.

## 0.2.2

### Patch Changes

- 4b07221: Add the built-in administrator execution-observability plugin with an expandable Assistant/conversation timeline and five read-only analysis tools. Reuse scoped existing execution and usage records, preserve unknown lifecycle phases and costs, and ship shared shadcn/Tailwind remote assets without new tables.

## 0.2.1

### Patch Changes

- aa33949: Show bundled Coding CLI brand logos in execution headers, project task/attempt views and resource cards. Prefer published color variants, retaining monochrome when unavailable. Project graphs expose authorized executor identity, keeping the latest implementation separate from review attempts and preserving registered business icons. Unknown tools retain generic icons; status, execution and collection mechanisms remain unchanged.

  Keep brand assets, licenses and the React component together in shadcn-ui/brand-icons. Provide a React-free data entry for server resource cards; Coding runtime identity mapping stays in its domain adapter.

- b86bba1: Preserve host-provided root font size and corner-radius variables in remote Views. Make shared React theme utilities prefer the corresponding host radius values and clamp fallback radii so compact themes remain valid.
- 49b60d4: Forward DOM refs through shared Button and PopoverTrigger components so React 18 Radix overlays anchor to the visible trigger, including composed Tooltip/Popover controls. Add regression tests for DOM ref forwarding and composed overlay triggers.

## 0.2.0

### Minor Changes

- 99d09ec: Release a coordinated minor update across all Xpert workspace packages, including the API, Web and Bosi applications, shared SDK and contracts, backend and UI libraries, bundled plugins, sandbox runtimes and documentation.
