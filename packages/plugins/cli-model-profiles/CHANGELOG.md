# @xpert-ai/cli-model-profiles

## 0.2.4

### Patch Changes

- 199a679: Add typed CLI authorization interactions and login lifecycle references. Codex profiles declare the structured account login protocol for their supported versions. Interaction data contains only bounded user prompts and excludes credentials and raw process output.
- 079c28f: Pin the default Codex CLI to 0.174.0 and qualify its native authentication, background JSONL execution and model bridge while retaining 0.159.2 compatibility.
- 8732e94: Use one standard SemVer matcher for Runtime and CLI profile compatibility, preserving exact installation and policy pins. Accept minimum-only and wildcard ranges, reject malformed declarations, and retain explicit prerelease admission. Codex declares >=0.159.2 for Runtime execution, native authentication, background transport and chat bridging without an implicit upper bound.
- Updated dependencies [91d7767]
- Updated dependencies [199a679]
- Updated dependencies [8732e94]
- Updated dependencies [9671c8f]
- Updated dependencies [16f203e]
- Updated dependencies [a980047]
- Updated dependencies [2d4cf18]
- Updated dependencies [6f0d06b]
- Updated dependencies [a6558af]
- Updated dependencies [27cae56]
- Updated dependencies [21f17b1]
- Updated dependencies [423c5d7]
- Updated dependencies [d60bde8]
- Updated dependencies [4d266aa]
- Updated dependencies [07956d9]
- Updated dependencies [59f270e]
- Updated dependencies [4fb8f50]
- Updated dependencies [b2e3503]
  - @xpert-ai/contracts@3.41.0
  - @xpert-ai/plugin-sdk@3.41.0

## 0.2.3

### Patch Changes

- 4e56d50: Expose the existing validated Project task snapshot in Runtime context without reply routing, new permissions or environment-specific task dispatch. Runtime adapters can combine task purpose with the host runner receipt to provide workspace instructions. Clarify coordinator and Coding Runtime responsibilities in the cloud-coding skill to avoid nested CLI execution and untracked Shell fallback during delegated delivery.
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

## 0.2.2

### Patch Changes

- 4995ec0: Publish the shared Computer Codex isolation-policy contract, launch-conflict and environment-unavailable errors, and matching metric events. Update bundled cloud-coding guidance and Codex profile revision 7 to inherit the host policy and distinguish model availability from command readiness.

  The managed Computer launcher, command preflight and seccomp changes are implemented and released by Xpert Pro; this shared-package update alone does not add those runtime capabilities to an OSS installation.

- 9585d4e: Resolve custom native model capabilities and credentials from the authorized provider model record. Pass the selected model's reasoning effort to Codex, accept namespaces containing only client-executed Responses tools, preserve budget callbacks across separate LangChain module copies, and report sanitized native transport diagnostics.
- Updated dependencies [4995ec0]
- Updated dependencies [9585d4e]
- Updated dependencies [1c7c7dc]
- Updated dependencies [15e3ad0]
- Updated dependencies [7535029]
- Updated dependencies [b21c640]
- Updated dependencies [4820bf3]
- Updated dependencies [4a22aea]
- Updated dependencies [8741bfe]
- Updated dependencies [47c4d17]
- Updated dependencies [f9b312a]
- Updated dependencies [a724133]
  - @xpert-ai/contracts@3.28.0
  - @xpert-ai/plugin-sdk@3.28.0

## 0.2.1

### Patch Changes

- 80b5c53: Update the bundled cloud-coding instructions to inherit the host's Codex permission
  policy instead of forcing workspace-write. Document the Xpert Pro Computer default
  of disabling Codex's inner sandbox inside its isolated container while preserving
  explicit restricted policies. Advance the Codex profile revision to 6 to keep shared
  profile metadata aligned with the managed launcher update.
- Updated dependencies [c553b26]
- Updated dependencies [d55c27c]
- Updated dependencies [a6f9323]
- Updated dependencies [37ae32f]
  - @xpert-ai/contracts@3.26.1
  - @xpert-ai/plugin-sdk@3.26.1

## 0.2.0

### Minor Changes

- bf33018: Expose optional version-pinned CLI background transports and V2 execution receipts that separate business cwd from managed execution records. Preserve V1 receipts and support bounded runtime reads.

### Patch Changes

- 1df94f0: Add version-qualified background CLI profiles for Claude Code 2.1.63, CodeBuddy
  2.161.1 and Kimi Code 2.1.1. Support an optional literal argv prompt argument in
  the SDK JSONL transport contract. Configure isolated settings and explicit
  permission modes; Kimi advertises only allow because its prompt mode forces
  automatic approval. Keep revisions unchanged for unrelated tools.

  Execution still requires a matching host transport and Agent Runtime adapter.

- bf33018: Make managed background Coding CLI permissions configurable through the existing
  tenant model execution policy, defaulting to allow with per-tool restricted
  overrides. Pin the selected mode in runner receipts and keep evidence-only review
  restrictions. Advertise supported modes in CLI profiles; leave interactive and
  managed shell sessions unchanged.
- b86bba1: Bundle shared model profiles for Codex, Claude Code, OpenCode, Aider, Qwen Code, Kimi and CodeBuddy, with a pinned toolchain and cloud-coding skill. Route shell-driven coding work through execution-scoped platform model access and enable coding tools with default policies.

  Load the optional local-shell sandbox plugin when explicitly configured and align its registration metadata with its package release. Keep sandbox service discovery passive and distinguish configuration errors from unavailable services.

- f5add6a: Remove the ModelExecution per-request input cap and the byte/token comparison from
  Chat, native and bridged CLI requests. Read and discard legacy maxInputTokens in
  persisted policies and grants. Reserve estimated request tokens plus output against
  cumulative budgets; settle using provider usage facts as before.

  Expose the selected model's catalog context window to CLI profiles instead of deriving
  it from tenant input limits. Custom CLI profiles must migrate from limits.maxInputTokens
  to optional model.contextWindow. Upgrade the host and profiles together and start a new
  execution to regenerate CLI configuration.

  Remove the extra output cap and fixed Qwen/CodeBuddy turn caps. Use optional catalog
  output metadata for CLI configuration, make execution token budgets explicit opt-ins,
  and distinguish rate/concurrency errors from budget exhaustion. Honor active response
  streams using an inactivity timer, and do not recover live grants as lost workers solely
  because their calls are old. Republished Assistant versions no longer invalidate an
  otherwise authorized execution.

- Updated dependencies [d18aa7f]
- Updated dependencies [b86bba1]
- Updated dependencies [a01cd48]
- Updated dependencies [1df94f0]
- Updated dependencies [bf33018]
- Updated dependencies [bf33018]
- Updated dependencies [aa33949]
- Updated dependencies [d4dba33]
- Updated dependencies [01fd502]
- Updated dependencies [deff039]
- Updated dependencies [b66bdcc]
- Updated dependencies [b86bba1]
- Updated dependencies [f5add6a]
- Updated dependencies [c941907]
- Updated dependencies [c0dd14c]
- Updated dependencies [00b626e]
- Updated dependencies [3142346]
- Updated dependencies [3185f56]
- Updated dependencies [98a7367]
- Updated dependencies [55ec356]
- Updated dependencies [00db21e]
- Updated dependencies [fffb0f4]
- Updated dependencies [d81dbe2]
- Updated dependencies [a131790]
  - @xpert-ai/contracts@3.20.0
  - @xpert-ai/plugin-sdk@3.20.0
