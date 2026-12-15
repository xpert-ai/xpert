---
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
'@xpert-ai/desktop': patch
'@xpert-ai/contracts': patch
'@xpert-ai/server-ai': patch
'@xpert-ai/plugin-draft': patch
---

Upgrade the ChatKit packages to 0.31 and require ChatKit UI 0.31.2 or later
in the 0.31 series. This release adds a floating conversation in fullscreen
Workbench, supports Markdown in clarification questions and restores file path
tooltips when keyboard focus returns quickly. It also prevents duplicate user
messages after a refresh and keeps narrow-screen Workbench drawers open
while users interact with menus.

Deploy the API that returns `allowedActions` in Assistant runtime capabilities
before updating Cloud. ChatKit checks `sandbox.service.read` before requesting
services and `sandbox.service.stop` before stopping one. Missing grants disable
sandbox controls while chat remains available.
