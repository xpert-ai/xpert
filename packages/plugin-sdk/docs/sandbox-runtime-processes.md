# Sandbox processes for Runtime Providers and trusted plugins

These additive SDK contracts describe scoped process access. An SDK declaration or a managed profile does not grant execution access: the host must supply a matching implementation and reauthorize each operation. Hosts without that implementation remain unsupported; adapters must not substitute a host shell or another execution environment.

## Runtime Provider access

A managed Runtime Provider can declare `environment: sandbox` and return a deployment with `type: sandbox`, executable, arguments, environment and bounded timeout. Deployment settings originate in installed provider code. Callers cannot add tenant, workspace-root or mount overrides to the deployment schema.

Resolve `AgentSandboxProcessCapability` from the invocation context's existing capability registry. Capability keys use stable string identities across SDK copies. Do not resolve platform services through SDK class identity or CQRS.

`prepare(invocationId)` returns the process receipt for the authorized invocation. Its environment, process and execution-directory references identify the original work; they are not independent access grants. The host must validate the invocation and receipt on subsequent calls. `start` receives a checkpoint callback that must succeed before the first process launch. Persist and reuse the same receipt when observing or cancelling work.

`running`, `exited` and `unknown` are infrastructure observations. Exit code zero is not business acceptance. An unknown outcome does not authorize a new launch. Observation and stopping must not create a replacement environment; the optional `ISandboxProvider.findExisting` interface distinguishes confirmed absence (`null`) from authorization or transport errors (rejection).

Public `readFile` / `writeFile` paths are relative to the invocation execution directory. A null expected hash means create-only; a hash means compare-and-swap. These business files must not carry account credentials.

## Explicit process startup

Managed-service adapters distinguish startup semantics through `SandboxManagedServiceStartOptions.startupMode`.
Omission or `service` retains the existing readiness contract. `process` observes the launched process immediately;
a quick exit preserves its exit code instead of becoming a readiness error. Process mode excludes port and log
readiness conditions. Its return value does not establish business success, even when the exit code is zero.
Private attachments do not select or override either mode. Scoped invocation and trusted-plugin process APIs
select `process` in the host, independently of whether files are attached. The NsJail host checks the Runner's
separate `processStartup` capability before launching; an older Runner cannot silently ignore this mode.
Deploy the paired host wiring before enabling process-mode consumers. Ordinary service callers keep their existing default.

## Optional private files

Check `privateFiles` or use `resolveSandboxPrivateFiles` at the sandbox adapter boundary. Older backends without the complete interface remain unsupported. Resolution checks structural method availability, not authorization or the backend's isolation guarantees.

A private attachment is bound to one environment generation and process. Prepare it and write the required bounded files before startup; pass its exact handle through the optional start argument. Claiming seals the attachment against further writes and reuse. Once the process tree is confirmed stopped, collect required updates through `readPrivateFile`, persist them in plugin-owned protected storage, then release the attachment. Losing the original environment or generation must not silently prepare a replacement during recovery.

Private content stays outside Project Files, artifacts, ordinary logs and persisted process environment settings. It must not be logged in request bodies or errors. The process and its descendants can access their attached files; this is not isolation from code executing inside that same process environment. Concrete size, storage and termination enforcement belongs to the adapter and host implementation, not this SDK declaration.

## Independent trusted-plugin operations

`PluginSandboxOperationsCapability` supports trusted server-side plugin work without fabricating a business conversation or project. Its scoped API identifies the original tenant, organization, user and installed plugin; constructing a scope does not grant access. The host must verify that scope, plugin enablement and resource ownership on every operation.

The plugin supplies a stable operation ID and provider to `prepare`, checkpoints the original receipt before `start`, and uses it for subsequent inspection, stopping and private-file collection. Executable inputs originate in trusted plugin code and must not be exposed as arbitrary frontend or model commands. Account selection, credentials, CLI protocols and business outcomes remain plugin responsibilities.

## Delivery boundary

These contracts require compatible host and sandbox implementations. This SDK change alone does not install an implementation, migrate managed-service storage or publish a new package. Deploy the separately reviewed host and Runner changes before enabling consumers of these capabilities. Local tests against paired source builds do not establish compatibility with an older published SDK or an unvalidated external adapter.
