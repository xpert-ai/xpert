---
'@xpert-ai/plugin-sdk': minor
'@xpert-ai/server-ai': patch
'@xpert-ai/xpert-api': patch
'@xpert-ai/xpert-ui': patch
---

Let middleware providers customize Assistant template portability through provider registration metadata in the existing strategy registry, keeping the runtime middleware interface independent of template policies. Providers validate reusable options, omit instance bindings and restore compatible local bindings during upgrades; registered middleware with empty options can be shared without a policy declaration, while non-empty options require explicit migration rules.

Preserve required nodes and tool switches for skill engineering, skill feedback and sandbox files. Move connector binding and skill dependency rules to their owning providers. Keep legacy publications readable without installed plugins while checking provider availability and imported options before installation and upgrade.
