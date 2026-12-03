---
'@xpert-ai/xpert-api': patch
---

Declare the Redis client used by the API and its server packages so Docker builds
and production installs resolve the supported Redis 4.7.1 client consistently.
