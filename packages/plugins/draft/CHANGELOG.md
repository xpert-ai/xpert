# @xpert-ai/plugin-draft

## 12.1.12

### Patch Changes

- f1f8c7a: Upgrade the ChatKit UI and types packages to 0.35.1 and refresh the isolated
  application locks for the latest ChatKit release.
- Updated dependencies [f1f8c7a]
- Updated dependencies [b1ccfee]
  - @xpert-ai/contracts@3.44.5
  - @xpert-ai/plugin-sdk@3.44.5

## 12.1.11

### Patch Changes

- e70ee1f: Upgrade the ChatKit packages to 0.35.0 for Workbench view starters, clearer
  project-view access failures, backend error details and active-run controls.
- Updated dependencies [ce12b68]
- Updated dependencies [e70ee1f]
  - @xpert-ai/contracts@3.44.4
  - @xpert-ai/plugin-sdk@3.44.4

## 12.1.10

### Patch Changes

- 90b8118: Upgrade the ChatKit packages to 0.34.0 for Workbench URL starters, permissioned
  terminal navigation and live subagent transcript updates. Include the new
  conversation recovery and project access behavior in the application images.
- Updated dependencies [90b8118]
  - @xpert-ai/contracts@3.44.3
  - @xpert-ai/plugin-sdk@3.44.3

## 12.1.9

### Patch Changes

- b8223da: Upgrade ChatKit UI and types to 0.33.1. Match plan approvals to their tool calls,
  keep Workbench recovery available after project access is denied, and refresh
  stale widgets without interrupting an active reply.
- Updated dependencies [b8223da]
  - @xpert-ai/contracts@3.44.2
  - @xpert-ai/plugin-sdk@3.44.2

## 12.1.8

### Patch Changes

- 84c4161: Upgrade the shared ChatKit packages to 0.33.0. Users can follow the assistant's
  default model and preview project setup before creation. Deploy the matching
  project APIs and enable the Office preview views for document previews.
- Updated dependencies [84c4161]
- Updated dependencies [9865f01]
  - @xpert-ai/contracts@3.44.1
  - @xpert-ai/plugin-sdk@3.44.1

## 12.1.7

### Patch Changes

- edd5e08: Update the shared ChatKit packages to 0.32.0. Workbench now retains drafts and
  selections when views reopen and offers recovery for stalled conversations.
  Resource cards can use the server action gateway to refresh, quote, review and
  confirm actions. Deploy the matching API with Cloud to enable these actions.
- Updated dependencies [edd5e08]
- Updated dependencies [22505da]
- Updated dependencies [bfe33bc]
  - @xpert-ai/contracts@3.44.0
  - @xpert-ai/plugin-sdk@3.44.0

## 12.1.6

### Patch Changes

- 5088357: Upgrade the ChatKit packages to 0.31 and require ChatKit UI 0.31.2 or later
  in the 0.31 series. This release adds a floating conversation in fullscreen
  Workbench, supports Markdown in clarification questions and restores file path
  tooltips when keyboard focus returns quickly. It also prevents duplicate user
  messages after a refresh and keeps narrow-screen Workbench drawers open
  while users interact with menus.

  Deploy the API that returns `allowedActions` in Assistant runtime capabilities
  before updating Cloud. ChatKit checks `sandbox.service.read` before requesting
  services and `sandbox.service.stop` before stopping one. Missing grants disable
  sandbox controls while chat remains available.

- be1e300: Complete Hugeicons Free Stroke Rounded migration across Cloud business pages, dynamic navigation, shared Formly controls, file-type glyphs, Desktop, shared React controls and built-in remote views. Preserve icon direction, loading/selection/copy feedback, inherited foreground and accessible labels. Keep brand/plugin assets, avatars, specialized diagrams and ChatKit-JS unchanged, with legacy caller-provided icon interfaces still supported.
- Updated dependencies [3693b29]
- Updated dependencies [5088357]
- Updated dependencies [2d92230]
  - @xpert-ai/contracts@3.43.1
  - @xpert-ai/plugin-sdk@3.43.1

## 12.1.5

### Patch Changes

- eaa6101: Upgrade ChatKit to 0.30.0 across Cloud, Bosi Desktop, server contracts and the
  draft plugin. Include semantic tool timelines and image previews, side-chat
  lifecycle menus and numbered titles, improved Workbench tabs and launcher,
  and stable hosted-session renewal. Keep workspace and all deployment locks
  aligned with the published packages.
- Updated dependencies [9046284]
- Updated dependencies [eaa6101]
- Updated dependencies [e39193c]
- Updated dependencies [7036731]
- Updated dependencies [e4ac458]
- Updated dependencies [2e24728]
- Updated dependencies [32a0ca0]
- Updated dependencies [48df540]
- Updated dependencies [05e4a0b]
  - @xpert-ai/contracts@3.40.0
  - @xpert-ai/plugin-sdk@3.40.0

## 12.1.4

### Patch Changes

- 261e450: Upgrade ChatKit UI to 0.29.0 with Xpert SDK 0.30.0, retaining the compatible
  0.28.0 Angular, Web Component, shared runtime and type packages across Cloud,
  Bosi Desktop and server contracts. Route writable spreadsheet files to installed
  editor plugins and include follow-up recovery fixes, with consistent dependency
  versions across workspace and deployment locks.
- Updated dependencies [8529cf0]
- Updated dependencies [8b46342]
- Updated dependencies [261e450]
- Updated dependencies [fd1ddcd]
- Updated dependencies [c00d8c1]
- Updated dependencies [8295c71]
- Updated dependencies [426a843]
- Updated dependencies [d15d7e6]
- Updated dependencies [4c9e182]
  - @xpert-ai/contracts@3.39.0
  - @xpert-ai/plugin-sdk@3.39.0

## 12.1.2

### Patch Changes

- c238eb6: Update the coordinated ChatKit packages for shared resource navigation, provider icons, editable prompt drafts, and Remote View OAuth popups. Align the workspace, API, Web and Desktop dependency locks with the published release.
- Updated dependencies [6b9b857]
- Updated dependencies [5bfc27b]
- Updated dependencies [c238eb6]
- Updated dependencies [7c65f33]
- Updated dependencies [1e59570]
- Updated dependencies [608ce5f]
- Updated dependencies [eb44fd1]
- Updated dependencies [4e56d50]
- Updated dependencies [8a639bb]
- Updated dependencies [674b534]
- Updated dependencies [db88c62]
- Updated dependencies [b0ef7bf]
- Updated dependencies [f5b727d]
- Updated dependencies [bd53631]
  - @xpert-ai/plugin-sdk@3.35.0
  - @xpert-ai/contracts@3.35.0

## 12.1.1

### Patch Changes

- 7e9e3db: Support a separate browser-reachable signing endpoint for private S3-compatible buckets, preserve object content types through unified uploads and quota wrappers, validate signed URL expiry, encode public object keys, and invalidate tenant settings caches after changing the default provider. Document the POSIX Workspace/Artifact boundary and add real MinIO regression coverage.
- Updated dependencies [31fa495]
- Updated dependencies [31fa495]
- Updated dependencies [3c37f0f]
- Updated dependencies [8d2caf2]
- Updated dependencies [31fa495]
- Updated dependencies [fc9bd43]
- Updated dependencies [31fa495]
- Updated dependencies [23d499f]
- Updated dependencies [f36d183]
- Updated dependencies [1c02f14]
- Updated dependencies [591a751]
- Updated dependencies [0e41849]
- Updated dependencies [d3523eb]
- Updated dependencies [e31bdce]
- Updated dependencies [7e9e3db]
- Updated dependencies [d500d54]
- Updated dependencies [58f86f3]
- Updated dependencies [8ba2e83]
- Updated dependencies [04954f6]
  - @xpert-ai/contracts@3.34.0
  - @xpert-ai/plugin-sdk@3.34.0

## 12.1.0

### Minor Changes

- 99d09ec: Release a coordinated minor update across all Xpert workspace packages, including the API, Web and Bosi applications, shared SDK and contracts, backend and UI libraries, bundled plugins, sandbox runtimes and documentation.

### Patch Changes

- 1e44173: Upgrade ChatKit UI to 0.5.13 and align ChatKit types on 0.5.9 across the host packages. Include the released history loading, reasoning, composer file selector, and plugin-provided approval presentation improvements.
- Updated dependencies [8a78318]
- Updated dependencies [1e44173]
- Updated dependencies [c953822]
- Updated dependencies [b7983c8]
- Updated dependencies [08f66e7]
- Updated dependencies [b62543f]
- Updated dependencies [5f26e05]
- Updated dependencies [99d09ec]
  - @xpert-ai/contracts@3.19.0
  - @xpert-ai/plugin-sdk@3.19.0

## 12.0.7

### Patch Changes

- Updated dependencies [5213185]
  - @xpert-ai/plugin-sdk@3.18.7

## 12.0.6

### Patch Changes

- Updated dependencies [9a2a2a0]
- Updated dependencies [a8a251d]
- Updated dependencies [089e3ff]
- Updated dependencies [983b730]
  - @xpert-ai/contracts@3.18.6
  - @xpert-ai/plugin-sdk@3.18.6

## 12.0.5

### Patch Changes

- Updated dependencies [6a51c17]
- Updated dependencies [95ec638]
- Updated dependencies [8402f72]
  - @xpert-ai/contracts@3.18.5
  - @xpert-ai/plugin-sdk@3.18.5

## 12.0.4

### Patch Changes

- Updated dependencies [3f72082]
- Updated dependencies [7b97fee]
- Updated dependencies [4be390b]
- Updated dependencies [63cd444]
- Updated dependencies [4e8c7ed]
  - @xpert-ai/contracts@3.18.4
  - @xpert-ai/plugin-sdk@3.18.4

## 12.0.3

### Patch Changes

- Updated dependencies [d107704]
  - @xpert-ai/contracts@3.18.2
  - @xpert-ai/plugin-sdk@3.18.3

## 12.0.2

### Patch Changes

- Updated dependencies [e260743]
  - @xpert-ai/plugin-sdk@3.18.2
  - @xpert-ai/contracts@3.18.1

## 12.0.1

### Patch Changes

- Updated dependencies [a86016e]
  - @xpert-ai/plugin-sdk@3.18.1

## 12.0.0

### Patch Changes

- Updated dependencies [477b711]
- Updated dependencies [dad112d]
- Updated dependencies [8e63a8b]
- Updated dependencies [1c71b75]
- Updated dependencies [d45a0c8]
  - @xpert-ai/plugin-sdk@3.18.0
  - @xpert-ai/contracts@3.18.0

## 11.0.6

### Patch Changes

- Updated dependencies [afb69b7]
  - @xpert-ai/contracts@3.17.6
  - @xpert-ai/plugin-sdk@3.17.6

## 11.0.5

### Patch Changes

- Updated dependencies [9e59e41]
  - @xpert-ai/contracts@3.17.5
  - @xpert-ai/plugin-sdk@3.17.5

## 11.0.4

### Patch Changes

- Updated dependencies [7b6954a]
  - @xpert-ai/plugin-sdk@3.17.4
  - @xpert-ai/contracts@3.17.4

## 11.0.3

### Patch Changes

- Updated dependencies [754866e]
  - @xpert-ai/plugin-sdk@3.17.3
  - @xpert-ai/contracts@3.17.3

## 11.0.2

### Patch Changes

- Updated dependencies [fa1306a]
  - @xpert-ai/contracts@3.17.2
  - @xpert-ai/plugin-sdk@3.17.2

## 11.0.1

### Patch Changes

- Updated dependencies [612baea]
  - @xpert-ai/contracts@3.17.1
  - @xpert-ai/plugin-sdk@3.17.1

## 11.0.0

### Patch Changes

- Updated dependencies [747732e]
- Updated dependencies [e44e5bc]
  - @xpert-ai/plugin-sdk@3.17.0
  - @xpert-ai/contracts@3.17.0

## 10.0.1

### Patch Changes

- Updated dependencies [57721a6]
  - @xpert-ai/plugin-sdk@3.16.1

## 10.0.0

### Patch Changes

- Updated dependencies [b800da5]
  - @xpert-ai/plugin-sdk@3.16.0
  - @xpert-ai/contracts@3.16.0

## 9.0.18

### Patch Changes

- Updated dependencies [2f6bf18]
  - @xpert-ai/contracts@3.15.18
  - @xpert-ai/plugin-sdk@3.15.18

## 9.0.17

### Patch Changes

- Updated dependencies [0a90701]
  - @xpert-ai/plugin-sdk@3.15.17
  - @xpert-ai/contracts@3.15.17

## 9.0.16

### Patch Changes

- Updated dependencies [90a268b]
  - @xpert-ai/contracts@3.15.16
  - @xpert-ai/plugin-sdk@3.15.16

## 9.0.15

### Patch Changes

- Updated dependencies [a26a776]
- Updated dependencies [8a0eba3]
- Updated dependencies [5d4a308]
- Updated dependencies [e3d3c26]
  - @xpert-ai/plugin-sdk@3.15.15
  - @xpert-ai/contracts@3.15.15

## 9.0.14

### Patch Changes

- Updated dependencies [8a46f00]
  - @xpert-ai/contracts@3.15.14
  - @xpert-ai/plugin-sdk@3.15.14

## 9.0.13

### Patch Changes

- Updated dependencies [25664c9]
- Updated dependencies [b269a84]
  - @xpert-ai/contracts@3.15.13
  - @xpert-ai/plugin-sdk@3.15.13

## 9.0.12

### Patch Changes

- Updated dependencies [b8bac1f]
- Updated dependencies [b905a58]
  - @xpert-ai/contracts@3.15.12
  - @xpert-ai/plugin-sdk@3.15.12

## 9.0.11

### Patch Changes

- Updated dependencies [aa16ee9]
  - @xpert-ai/plugin-sdk@3.15.11
  - @xpert-ai/contracts@3.15.11

## 9.0.10

### Patch Changes

- Updated dependencies [c9d8401]
  - @xpert-ai/plugin-sdk@3.15.10
  - @xpert-ai/contracts@3.15.10

## 9.0.9

### Patch Changes

- Updated dependencies [601438f]
  - @xpert-ai/plugin-sdk@3.15.9
  - @xpert-ai/contracts@3.15.9

## 9.0.8

### Patch Changes

- Updated dependencies [7ab7aa1]
- Updated dependencies [121ced0]
  - @xpert-ai/contracts@3.15.8
  - @xpert-ai/plugin-sdk@3.15.8

## 9.0.7

### Patch Changes

- Updated dependencies [5e553ae]
  - @xpert-ai/plugin-sdk@3.15.7

## 9.0.6

### Patch Changes

- Updated dependencies [3249145]
  - @xpert-ai/plugin-sdk@3.15.6
  - @xpert-ai/contracts@3.15.7

## 9.0.5

### Patch Changes

- Updated dependencies [0473ce2]
  - @xpert-ai/plugin-sdk@3.15.5
  - @xpert-ai/contracts@3.15.6

## 9.0.4

### Patch Changes

- Updated dependencies [693806f]
  - @xpert-ai/plugin-sdk@3.15.4
  - @xpert-ai/contracts@3.15.5

## 9.0.3

### Patch Changes

- Updated dependencies [bdcb73b]
  - @xpert-ai/plugin-sdk@3.15.3
  - @xpert-ai/contracts@3.15.4

## 9.0.2

### Patch Changes

- Updated dependencies [481ffba]
  - @xpert-ai/plugin-sdk@3.15.2
  - @xpert-ai/contracts@3.15.3

## 9.0.1

### Patch Changes

- Updated dependencies [8fded17]
  - @xpert-ai/plugin-sdk@3.15.1
  - @xpert-ai/contracts@3.15.2

## 9.0.0

### Patch Changes

- Updated dependencies [c1e4da2]
  - @xpert-ai/plugin-sdk@3.15.0
  - @xpert-ai/contracts@3.15.1

## 8.0.0

### Patch Changes

- Updated dependencies [6f679b8]
  - @xpert-ai/plugin-sdk@3.14.0
  - @xpert-ai/contracts@3.15.0

## 7.0.0

### Patch Changes

- Updated dependencies [54cff15]
- Updated dependencies [6978bfd]
  - @xpert-ai/plugin-sdk@3.13.0
  - @xpert-ai/contracts@3.14.0

## 6.0.0

### Patch Changes

- Updated dependencies [e6528c8]
- Updated dependencies [f23228b]
  - @xpert-ai/contracts@3.13.0
  - @xpert-ai/plugin-sdk@3.12.2

## 5.0.1

### Patch Changes

- Updated dependencies [6a17eca]
  - @xpert-ai/plugin-sdk@3.12.1
  - @xpert-ai/contracts@3.12.1

## 5.0.0

### Patch Changes

- Updated dependencies [d017897]
  - @xpert-ai/plugin-sdk@3.12.0
  - @xpert-ai/contracts@3.12.0

## 4.0.1

### Patch Changes

- Updated dependencies [7418eef]
  - @xpert-ai/plugin-sdk@3.11.2

## 4.0.0

### Patch Changes

- Updated dependencies [d92d0f2]
  - @xpert-ai/plugin-sdk@4.0.0
  - @xpert-ai/contracts@3.11.0

## 3.0.0

### Patch Changes

- Updated dependencies [49101da]
  - @xpert-ai/plugin-sdk@3.11.0
  - @xpert-ai/contracts@3.10.1

## 2.0.0

### Patch Changes

- Updated dependencies [a83c9ea]
  - @xpert-ai/plugin-sdk@3.10.0

## 1.0.0

### Patch Changes

- Updated dependencies [df9d7e2]
  - @xpert-ai/plugin-sdk@4.0.0
  - @xpert-ai/contracts@3.10.0

## 0.0.9

### Patch Changes

- Updated dependencies [2acc11a]
  - @xpert-ai/contracts@3.9.9
  - @xpert-ai/plugin-sdk@3.9.9

## 0.0.8

### Patch Changes

- Updated dependencies [2558760]
  - @xpert-ai/contracts@3.9.8
  - @xpert-ai/plugin-sdk@3.9.8

## 0.0.7

### Patch Changes

- Updated dependencies [9e37ff9]
  - @xpert-ai/plugin-sdk@3.9.5
  - @xpert-ai/contracts@3.9.5

## 0.0.6

### Patch Changes

- Updated dependencies [07057a6]
  - @xpert-ai/contracts@3.9.4
  - @xpert-ai/plugin-sdk@3.9.4

## 0.0.5

### Patch Changes

- Updated dependencies [ea234e5]
- Updated dependencies [4920c48]
  - @xpert-ai/plugin-sdk@3.9.3
  - @xpert-ai/contracts@3.9.3

## 0.0.4

### Patch Changes

- Updated dependencies [8187f99]
  - @xpert-ai/plugin-sdk@3.9.2
  - @xpert-ai/contracts@3.9.2

## 0.0.3

### Patch Changes

- Updated dependencies [e040933]
  - @xpert-ai/plugin-sdk@3.9.1
  - @xpert-ai/contracts@3.9.1

## 0.0.2

### Patch Changes

- Updated dependencies [4dcf5b5]
- Updated dependencies [7fff870]
- Updated dependencies [c76facd]
- Updated dependencies [5b5c8ef]
  - @xpert-ai/plugin-sdk@3.9.0
  - @xpert-ai/contracts@3.9.0

## 0.0.2-beta.1

### Patch Changes

- Updated dependencies
  - @xpert-ai/plugin-sdk@3.9.0-beta.2
  - @xpert-ai/contracts@3.9.0-beta.2

## 0.0.2-beta.0

### Patch Changes

- Updated dependencies
  - @xpert-ai/plugin-sdk@3.9.0-beta.1
  - @xpert-ai/contracts@3.9.0-beta.1
