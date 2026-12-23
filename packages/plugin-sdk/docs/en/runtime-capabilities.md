# Platform capabilities and scoped operations

## Choosing an API

NestJS services inside the host inject domain services directly. The host authorizes a caller and binds each operation to its execution before invoking a plugin. Plugins use the APIs supplied by the current callback. Never derive identity, binding IDs or permissions from tool arguments or iframe data.

| Scoped key                                       | Host binding                                        |
| ------------------------------------------------ | --------------------------------------------------- |
| `ConnectorRuntimeCapability`                     | Selected connector bindings and execution identity  |
| `ActorTokenRuntimeCapability`                    | Caller identity, delegation claims and token cache  |
| `KnowledgeDocumentVisualAssetsRuntimeCapability` | Issued document image paths and execution identity  |
| `AgentInvocationRuntimeCapability`               | Authorized Agent binding and caller                 |
| `AgentExecutionRunnerCapability`                 | Authorized runner for the execution, when available |

The SDK no longer exports the five corresponding factories. The host does not register their IDs. In middleware use `context.runtime.capabilities`. In a View use the capabilities supplied by that View. A missing operation must remain unavailable. Never fall back to another registry or retain an API for a later call.

Stateless domain operations such as Knowledgebase and Artifacts still perform their own authorization checks. Connector APIs reject empty selections. Visual asset APIs recheck document fingerprints and execution bindings before consuming issued paths.

## Analytics delegation

The host may provide `context.actorToken` to an authorized analytics provider in query, authoring and model setup callbacks. The API accepts only the selected integration's audience. It expires when the callback finishes. Do not persist it or include it in a response, definition or log.

```ts
if (!context.actorToken) throw new Error('Actor token unavailable')
const { token } = await context.actorToken.getToken({ audience: connection.audience })
context.signal.throwIfAborted()
```

Deploy providers that require this field together with a compatible host. Updating the SDK dependency alone cannot grant access.

## Agent invocation

Providers implement runtime strategies. The host authorizes individual invocations and supplies scoped operations.

`AgentInvocationRuntimeCapability` is the scoped consumer API for invoking an
approved Agent binding. Resolve the binding immediately before starting a call;
provide the host tool-call/operation ID for idempotency. The API captures identity
and rechecks workspace grants, target revision and provider provenance. Tools
cannot supply user/organization identity or arbitrary runner configuration.

```ts
const api = context.runtime.capabilities.require(AgentInvocationRuntimeCapability)
const target = await api.resolve(bindingId)
const invocation = await api.start({ target, callId: toolCallId, input: { prompt } })
// wait mode uses the host checkpoint adapter; background mode returns the ID.
const completed = await api.awaitResult(invocation.id)
```

`inspect`, `cancel` and `respond` operate on the same invocation. A cancelling or
unknown state is not proof of termination. Caller jobs must restore and authorize
their own identity before invoking a binding.

Providers implement `IAgentRuntimeStrategy` and use `@AgentRuntimeStrategy(key)`.
Persist a receipt with `context.checkpoint` before waiting for external work.
Declare checkpoint/session/no recovery accurately; reattachment must not send an
ambiguous prompt again. The strategy contract contains no graph types. The host
owns binding authorization, persistence, idempotency, waiting and audit history.
The native Xpert graph and native background Task transports are separate
strategies behind that same boundary. Providers must not call the Task facade
back from their own executor.

## Artifact source, ownership and resource authorization

`pluginName`, `resourceType`, and `resourceId` are the canonical source identity.
An optional `authorizationProviderKey` selects a registered content resource provider;
it authorizes that same `resourceId`. It does not change the owner, hide the artifact
from lists, or replace the share link's audience policy. Missing providers deny access.

```ts
await artifacts.createArtifact({
  source: { pluginName: '@example/documents', resourceType: 'page', resourceId: page.id },
  authorizationProviderKey: 'example.pages',
  scope: { projectId, userId: null },
  kind: 'markdown',
  title: page.title
})
```

Omit `scope.userId` to retain the current runtime user's ownership. Explicitly set it
to `null` with `projectId` for shared Project ownership. This clears only the stored
owner; authorization and `createdById` continue using the authenticated actor.
Project-owned artifacts require current Project read/edit/manage access even without
a resource provider. Ordinary user-owned artifacts retain their owner restriction
for management, including when a provider is configured.

Repeated creation preserves the resource authorization policy and Project ownership.
`findArtifactBySource` first resolves the current user's source identity, then a
Project-owned match, and reauthorizes it. Lists include currently authorized artifacts
and calculate pagination and totals after authorization. Provider checks currently
scan candidates in bounded batches; a future bulk-authorize API can optimize large lists.
Public/signed links still need their own audience/token checks; they cannot bypass a
protected resource's current ACL or a shared artifact's Project membership.

## Project content capabilities

Content extensions use server-authenticated `RuntimeActor` identities. Organization-bound APIs
require `OrganizationRuntimeActor`; Project APIs also support tenant-level Projects.
Never copy actor fields from a view action body. Views derive actors from their resolved host,
and jobs retain the authorized execution context.

| Capability                             | Responsibility                                                                                                                                                                                                             |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform.assistant.middleware-access` | `assertAccess({ actor, assistantId, scope, provider, requiredFeature })` checks the exact installed middleware using standalone Assistant access or Project membership + binding. Does not grant file/resource operations. |
| `platform.project.access`              | Human membership, editing/management and explicit Assistant binding.                                                                                                                                                       |
| `platform.project.files`               | Authorized Project file facade with CAS writes; shares Volume IO with WorkspaceFiles.                                                                                                                                      |
| `platform.project.knowledge`           | `ensureBinding({ actor, projectId, title })` creates/binds one Project-owned knowledge library.                                                                                                                            |
| `platform.content.resources`           | Resource authorization, plus an `identities` subinterface for organization principal/directory resolution.                                                                                                                 |
| `platform.content.documents`           | Model-backed collaborative documents, immutable revisions, publication and Assistant review.                                                                                                                               |
| `platform.content.references`          | Authorize containing document and target before dispatching reference hooks.                                                                                                                                               |
| `platform.content.editors`             | Editor discovery and resource routing; versioned opaque file IO with Project and source ACL checks. Concrete formats and edit operations belong to plugins.                                                                |
| `platform.connector.documents`         | Credential-bound remote document discovery/read; no implicit synchronization or remote write-back.                                                                                                                         |

`IContentResourceProvider.authorize` is mandatory. Optional `references`, `pages`, `publication`
and `locations` extension objects are independently composed in the same registration. Registering
an extension never grants access. The platform authorizes first, and the plugin validates its
source-specific relationships. Publication/location callbacks must tolerate retry.

`ContentDocumentInput.resourceId` identifies the **platform document**. `ContentSourceInput.sourceResourceId`
identifies the **provider's source**; never exchange them just because one plugin happens to use
the same UUID for both. `createChildPage` returns `{ documentId }`, reauthorized in the original Project.

Create/register a Markdown file directly through `ContentDocuments.register`. There is no old
editor migration API. Markdown model state stays in the platform; Spaces does not own parallel
collaboration rooms or review tables. Spreadsheet adapters only convert bytes to/from a typed grid;
callers still own source ACL, file versions and conflict handling.

Knowledge binding uses `platform.project` resource authority, independent of a Spaces installation.
Provisioning reuses the knowledge pipeline and requires its request/job context to match the explicit
actor. Project membership changes apply immediately to the bound library.

View providers that need middleware configuration or a scoped runtime use
`ViewMiddlewareRuntimeCapability.resolve({ context, provider, requiredFeature })`.
For capability entry points needing only an access assertion (Views, tools or trusted persisted jobs),
use `AssistantMiddlewareAccessRuntimeCapability.assertAccess` once per invocation:

```ts
await access.assertAccess({
  actor,
  assistantId,
  provider: 'spaces',
  requiredFeature: 'spaces',
  scope: projectId ? { type: 'project', projectId } : { type: 'assistant' }
})
```

The actor and scope come from trusted server context, not iframe/tool input. `assistant` scope
uses the published Assistant catalog policy. `project` scope uses current Project membership
and the requested Assistant binding, without adding catalog/workspace visibility requirements.
Project denial never falls back to standalone authority. Both scopes check active organization
membership and the requested published Assistant's graph. Resource services retain their own
Project, binding and operation ACLs; do not repeat middleware authorization per document or
collaboration recipient. Removing a feature disables its entry points, not the Project's documents.
Both share the same connected-provider/feature resolver; feature flags or a different provider
advertising the same feature are not authorization. Multiple connections to the requested provider
are rejected as ambiguous. There is no cross-request authorization cache.
Explicit-actor access is independent of content-resource identities and the ambient sender's credentials.

### File editors and text collaboration

Register editors with `@ContentEditorProvider(key)`. Metadata identifies the remote view and distinguishes `text-document` (Yjs model) from `file` (versioned binary codec). `ContentEditorRegistry.getTextModel` is reserved for the text collaboration pipeline.

A file editor supplies `create` and `validateFile`; its own service and Remote View implement concrete models and edit operations. The platform has no cell, workbook, slide or format patch protocol. A content resource provider exposes `editor.describe` and optional `editor.files.read/write` hooks. It owns location and atomic revision checks. Every capability call verifies the live actor, Project, Assistant binding and source permissions.

Use `workbench.content.resolve` with `{ resourceId, providerKey }`, then pass the returned `navigation` unchanged to `workbench.navigation.open`. The returned parameters preserve the source provider. Do not navigate the outer host or infer an editor from a filename in the remote UI. Text documents continue to use `platform.content.documents`; raw file writes cannot bypass its collaboration/publication pipeline.
