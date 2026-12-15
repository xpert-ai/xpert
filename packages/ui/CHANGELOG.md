# @xpert-ai/headless-ui

## 0.1.4

### Patch Changes

- be1e300: Complete Hugeicons Free Stroke Rounded migration across Cloud business pages, dynamic navigation, shared Formly controls, file-type glyphs, Desktop, shared React controls and built-in remote views. Preserve icon direction, loading/selection/copy feedback, inherited foreground and accessible labels. Keep brand/plugin assets, avatars, specialized diagrams and ChatKit-JS unchanged, with legacy caller-provided icon interfaces still supported.
- be1e300: Use Hugeicons Free Stroke Rounded for shared Angular control defaults, including loading, search, selection, sorting, pagination, date navigation and dialog actions. Complete sidebar dialog and workspace selector icons, and migrate Studio's agent/workflow panels, state inspector, feature configuration and assistant settings, including their shared model/variable pickers and prompt/code editor controls. Preserve caller-provided icons and templates, brand assets, canvas geometry and ChatKit-JS.

  Keep menu icon colors scoped to direct controls so nested colored workflow tiles retain their contrasting foreground in normal and active states.

- be1e300: Complete Hugeicons Free Stroke Rounded migration for dynamic feature, file, slash-command and skill icons, feature defaults and built-in automation templates. Preserve custom template icons and normalize existing built-in template names on load. Keep toolset icon assets, including Email and Planning, unchanged.
- 2aafe78: Adopt Hugeicons Free Stroke Rounded for Cloud navigation, including personal settings, the user menu, and Studio's inner sidebar and assistant switcher. Migrate Studio toolbars and their nested menus, node actions, variable/environment/command panels, version publishing, and checklists. Add a compatible SVG renderer to z-icon with explicit per-icon imports, preserve business and brand assets and specialized diagrams, and keep ChatKit unchanged.

## 0.1.3

### Patch Changes

- fa765b0: Manage model providers through named connections, typed model catalogs, compact configuration dialogs, and an inline plugin marketplace. Keep connection identity and model type visible in Assistant selection and membership configuration.

  Separate default model purposes from provider connections, add defaults for common media and retrieval model types, and migrate valid legacy defaults without changing credentials or existing Assistant bindings. Retain compatibility reads for unmigrated defaults.

  Add previewable, reversible bulk model replacement for editable Assistant drafts, and validate destination parameters when switching models so incompatible settings are not retained.

## 0.1.2

### Patch Changes

- 1f1c7b7: Explain unavailable plugin marketplace details without assuming that a package is nonexistent or private. Preserve structured lookup errors, localize access and availability guidance in English and Chinese, and offer retry for transient failures while keeping navigation back to the marketplace available.
- 5449238: Reset generation parameters when changing model identities while retaining client retries and same-model overrides. Preserve numeric input drafts and commit edits before saving. Persist explicitly cleared optional parameters without restoring defaults or sending them in provider requests, including ModelExecution snapshots and native protocols.

## 0.1.1

### Patch Changes

- c5299e6: Align tag-select fields, selected chips and suggestions with the shared theme and compact input density. Keep Assistant sharing buttons at a consistent page-local height with responsive alignment.

## 0.1.0

### Minor Changes

- 99d09ec: Release a coordinated minor update across all Xpert workspace packages, including the API, Web and Bosi applications, shared SDK and contracts, backend and UI libraries, bundled plugins, sandbox runtimes and documentation.

## 0.0.2

### Patch Changes

- d107704: Add Assistant Profile display contracts and capability/activity indicators, trusted Assistant version identities, and the feature-gated Profile tab slot. Expose static Middleware Tool names and human Project access to plugin server services, and provide the shared Zard Hover Card interaction primitive.
