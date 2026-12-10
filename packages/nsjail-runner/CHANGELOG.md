# @xpert-ai/nsjail-runner

## 0.5.0

### Minor Changes

- 33d8f2c: Add process-bound private tmpfs attachments outside business workspaces, with a 64 MiB capacity and a 4 MiB file channel. Bind handles to the original environment generation and process, enforce bounded no-follow file access and compare-and-swap writes, seal attachments at startup, and require confirmed process-tree termination before collection or release.

  Keep ordinary executions unchanged and advertise the optional processPrivateFiles capability. Include private-file unit checks in the Runner test command and real isolation, capacity, cancellation and generation-loss checks in image verification. Credentials and Coding-specific behavior remain owned by plugins.

  Advertise processStartup separately and honor the explicit startupMode contract. Process launches preserve quick-exit results independently of attachments; ordinary services still require readiness. Reject contradictory process/readiness requests before reserving or claiming an attachment, and do not report a service that exits during the default readiness grace period as running.

### Patch Changes

- e82a6fa: Distinguish a definitive pre-launch rejection from an unknown process result. Preserve generation-bound cancellation evidence, seal unstarted process identities against replay, and retain ordinary managed-service restart behavior.
- 292a6e0: Connect existing sandbox environments after host process loss without creating or replaying them. Preserve tenant, environment and conversation cache identity and restore workspace and storage-policy adapters. Older providers remain cache-only when they do not implement passive discovery.

  Wire the NsJail host to explicit process startup and bounded process-private files. Check Runner capabilities, validate attachment ownership and file responses, preserve create-only/CAS writes, and keep log reads, cancellation and private-file operations out of runtime recreation. Enforced storage budgets continue to reject unsupported unbounded sessions and private-file writes.

  Return a stable private_attachment_unavailable error code from the Runner. Treat release as idempotent only for confirmed absence of the original runtime or attachment; preserve unrelated 404, authorization and transport failures. Account, Coding and workflow logic remain outside this adapter.

## 0.4.7

### Patch Changes

- 8889a34: Align the isolation probe with the Runner's atomic workspace file capability and reuse the same authenticated health check after the OOM workload. Preserve memory containment assertions and include health response details when the post-OOM check fails.
- faea56c: Retry workspace manifest scans when concurrent file changes interrupt inspection. If all three scans encounter a change, JSON requests return HTTP 409 and active streams emit an error event with status 409. Both responses carry the code `workspace_snapshot_unstable`, which the API client preserves.
- b2e3503: Default account storage quotas to observation mode (`XPERT_STORAGE_QUOTA_MODE=observe`); retain explicit `enforce` mode, authorization, run concurrency admission, and temporary-space limits.

  On compatible NsJail runners, execute generated file helpers without a whole-workspace quota snapshot in observe mode. Coordinate mutations with the host file API through a filesystem lease, publish file contents atomically, and retain the original jail identity for uploads. Read-only helpers do not take the mutation lease. Arbitrary shell commands retain the bounded transaction and coordinate with file helpers; older runners retain their existing path. Mutating helpers enforce a 32 MiB per-file safety ceiling independently of account storage, and failed creates no longer fall back to replacing uploads.

  Roll out the API/SDK and NsJail runner together to enable the independent file channel. This does not remove the legacy shell transaction's limits or make unsynchronized external filesystem writers transactional.

## 0.4.6

### Patch Changes

- fdc02dc: Preserve results of sandbox commands with no file changes during concurrent host updates. Keep conflict checks for writes and report disappearing workspace entries as conflicts instead of internal errors.

## 0.4.5

### Patch Changes

- 1812c71: Rebuild the NsJail runner with the Compute, Document Node and Document Java runtime definitions from the updated Sandbox Runtime suite.

## 0.4.4

### Patch Changes

- 7a9e68b: Preserve workspace permissions for quota-limited commands and uploads on Docker Desktop and Linux. Leave inaccessible subtrees on the lower layer and update directory ownership only when it differs.

## 0.4.3

### Patch Changes

- c8748ab: Return explicit JSON null from tenant onboarding before initialization. Validate shared workspace directory ownership as the configured workspace identity when the privileged NsJail Runner sees caller-dependent ownership, preserving non-root execution and directory protection.

## 0.4.2

### Patch Changes

- 358591d: Initialize managed application and upload directories using the configured workspace UID/GID before they become visible. Safely recover the legacy root-owned `.apps` mountpoint without changing saved content, and verify concurrent non-root API access alongside sandbox isolation.

## 0.4.1

### Patch Changes

- c9d6119: Publish the NsJail runner with bounded workspace and temporary storage, including storage budget enforcement and its image acceptance checks.

## 0.4.0

### Minor Changes

- 47c4d17: Bind Sandbox jobs and host callbacks to durable execution generations. Redeliver original-target control, retain capacity until runtime and attached work actually settle, prevent implicit replay, and support explicit retries of settled generations. Add provider evidence and conservative legacy migration.

## 0.3.1

### Patch Changes

- Publish a develop candidate for the released NsJail runtime baseline synchronized from main, including the Compute and document runtime bindings and their image acceptance checks.

## 0.3.0

### Minor Changes

- c59009d: Add a built-in NsJail Compute Runtime Provider so open-source deployments can run Python and JavaScript Workspace Script Actions without a Pro Runtime Provider. The Runner includes the pinned Compute rootfs and a separate authenticated, offline Jobs protocol with read-only inputs, bounded scratch storage, cgroup v2 resource limits, streamed host invocations and deterministic cleanup. Update both API and Runner together; Compute remains unavailable on older Runners or without cgroup v2 isolation.
- 06be3c0: Provide hardened open-source NsJail bindings for AnyDoc and OpenDataLoader document Jobs, with locked native/Java/OCR dependencies, isolated profile lifecycles and real image acceptance checks. Correct document Artifact catalog families and validate release metadata. Deploy the matching API and Runner together; existing Runners fail document readiness closed.

### Patch Changes

- d80b159: Include Poppler and validate LibreOffice, fonts and two-page UTF-8 extraction before document preview execution. Add the isolated LibreOffice NsJail binding and retain dependency, conversion, extraction and timeout diagnostics. Publish a new Runtime Suite artifact and regenerate production digest bindings through the release workflow; existing production locks are not changed by this source fix.

## 0.2.2

### Patch Changes

- 1acb35c: Request a develop candidate for the NsJail runtime updates synchronized from main. Include the managed application-data verification script in the image and gate candidate publication on the image's protocol, isolation, and application-data checks.

## 0.2.1

### Patch Changes

- b8d81f7: Publish Runner protocol 3 with managed `.apps` data protection. Require an image Changeset for NsJail runtime changes and verify the published image's isolation, file channels and protected application data before updating candidate aliases.

## 0.2.0

### Minor Changes

- 99d09ec: Release a coordinated minor update across all Xpert workspace packages, including the API, Web and Bosi applications, shared SDK and contracts, backend and UI libraries, bundled plugins, sandbox runtimes and documentation.

### Patch Changes

- 79cc75a: Publish application Docker images only for their own Changesets. Build scoped candidates, require consumed Changesets for stable releases, and check that shared package releases include their consuming applications.
