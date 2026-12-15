# Authorizing actions on resources

Guards, domain services, and background jobs use [AuthorizationService](../../../server/src/authorization/authorization.service.ts) to check whether a subject can perform an action on a resource. The entry point authenticates the caller and gathers trusted access information. The resource policy evaluates the request. The domain service still checks data ownership, resource state, and the limits of the operation.

| Input    | Source                                                                        | Constraints                                                                                      |
| -------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Subject  | Identity authenticated or restored by the server                              | A user ID and tenant ID are required. Visitors never inherit member permissions.                 |
| Resource | Scope bound to the credential or a verified domain object                     | The resource type selects the policy. Request parameters cannot override the credential binding. |
| Action   | `@ResourceAction` on the handler or an action constant in domain code         | Unregistered resource types, unknown actions, and missing required facts result in denial.       |
| Context  | Organization, membership resolved by the server, and HTTP details when needed | Validate paths, query parameters, and headers. Never treat a request body as proof of access.    |

## How the server authorizes a request

[PublicSessionService](public-session/public-session.service.ts) issues short-lived credentials bound to a specific resource. For compatibility with existing deployments, the [issuance policy](public-session/public-session.policy.ts) retains the `PUBLIC_XPERT` binding for Assistants and uses `PUBLIC` for projects. The [credential policy](../../../server/src/shared/guards/credential-access.policy.ts) normalizes both bindings to `PUBLIC` before resource authorization.

The request runs as a communication user. The server restores the tenant, organization, and resource scope from the credential. Visitors cannot borrow permissions from the resource owner or from a user signed in to the same browser.

1. **Check the credential binding.** The [authentication guard](../../../server/src/shared/guards/api-key-or-client-secret.guard.ts) authenticates the caller and then checks [@AllowClientSecretBindings](../../../server/src/shared/decorators/allowed-client-secret-bindings.decorator.ts). Explicitly include `SecretTokenBindingType.PUBLIC` to admit public visitors. A method-level declaration replaces the controller's list, so include every binding the method supports.
2. **Authorize the visitor's action.** [Request authorization](../../../server/src/shared/guards/request-authorization.service.ts) requires a resource action and exactly one endpoint permission. The resource type bound to the credential selects a [registered policy](ai-authorization.ts). [AssistantPolicy](assistant.policy.ts) allows chat, access to the visitor's own conversations, and authorized Workbench operations. [ProjectPolicy](project.policy.ts) limits visitors to reads on the bound project. Shared View endpoints keep their `CHAT_VIEW` declaration. For a matching project request, the policy grants `XPERT_PROJECT_VIEW` without granting chat access. The decision applies only to that request.
3. **Enforce resource access.** Members continue to use existing access control lists (ACLs). For example, the [project guard](../xpert-project/guards/project.guard.ts) resolves membership before checking a member's declared action. When the request already carries an authorization decision, the guard verifies the action and project ID. Domain services still check ownership and state.

When members rely on a resource ACL and visitors need a separate endpoint permission, follow the [project conversation endpoints](../xpert-project/project.controller.ts). Their `@ResourceEndpointPermission` declaration applies only to credentials that require resource authorization. Combining it with `@Permissions` causes the server to reject those requests.

Action decorators supply metadata only. When adding a domain, call the authorization service from a guard or domain service and retain existing authentication, endpoint permissions, and resource checks. See the [project authorization guide](../xpert-project/PROJECT-AUTHORIZATION.md) for data visibility, action mappings, and frontend examples.

## Assistant runtime authorization

The [session helpers](assistant-session.ts) obtain the current subject and the Assistant bound to the credential. They use [AssistantPolicy](assistant.policy.ts) to check internal runtime actions. These actions grant no HTTP access. A missing binding, policy, or resource grant causes the request to fail without falling back to member permissions.

- **Side chats.** Copying requires `conversation.sideChat.copy`. Managing a side chat requires `conversation.sideChat.manage`. The caller first verifies the conversation ACL, creator, and association with the published Assistant version. It then limits the copy scope or validates the specific branch.
- **Environments.** Reading requires `assistant.environment.read`. The query must select the environment bound to the current public release of the Assistant. The tenant, organization, and workspace must match.
- **Workspaces.** Reading requires both `assistant.workspace.read` and `XPERT_VIEW`. Running requires both `assistant.workspace.run` and `CHAT_VIEW`. List and detail requests can access only the valid workspace bound to the current published version. Neither action grants edit or management rights.

## How ChatKit checks sandbox permissions

1. [SandboxServicePolicy](sandbox-service.policy.ts) uses one action map for endpoint decorators and capability discovery. It checks the credential binding, Assistant scope, organization, and existing role permissions. The [authorization module](ai-authorization.ts) registers the policy. An optional policy source can further restrict access.
2. After verifying the published Assistant and project scope, the [Assistant controller](../ai/assistant.controller.ts) calls `evaluateMany`. The existing `GET /api/ai/assistants/:id/runtime-capabilities` endpoint returns `allowedActions`. This list describes actions available in the current scope. Access to each thread still requires a separate check.
3. ChatKit checks `can('sandbox.service.read')` before initial loading, tool-triggered requests, session recovery, and polling. It checks `can('sandbox.service.stop')` for both the stop button and the request. If the list is pending, missing, or unavailable, ChatKit pauses sandbox requests. Chat and message subscriptions continue independently. Deploy the API that supplies the list before upgrading the client.
4. The [sandbox endpoints](../ai/sandbox-runtime.controller.ts) declare actions with `@RequireSandboxAction`. The [guard](../ai/sandbox-runtime.guard.ts) resolves the resource from the verified thread and calls `assertAllowed` again. Domain services check conversation ownership, project access, and the specific service. The server never accepts an authorization decision from the client.

## How Views use authorization decisions

Before loading member context, the [View service](../../../server/src/view-extension/view-extension.service.ts) verifies the subject, resource, operation, and original route parameters against the request decision. The host's [resolveViewAccess](../../../server/src/view-extension/host-definition.interface.ts) method chooses an access mode from the base context and the optional request grant. The decision stays on the server. Plugins and browsers never receive the decision object.

| Mode         | Behavior                                                                                                                                                                                                                                                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `standard`   | The host runs `resolve` and `canRead`, and the platform checks manifest permissions. Visitors to a public Assistant can access only its published Workbench. Conversation ownership and individual actions still require verification.                                                                                                             |
| `restricted` | The host lists readable slots, Views, and actions. It uses `withRead` to limit resource access to the current call. The platform verifies the built-in provider or the registered system plugin and its public read declarations. Restricted requests bypass member snapshots and caches and cannot use file sessions, uploads, or draft bindings. |
| `denied`     | The platform rejects access. It also rejects public credentials without a matching request grant or host implementation. A failed restricted read never falls back to member access.                                                                                                                                                               |

A View can declare `access: { publicVisitor: 'deny' }` in its manifest, as the [knowledge base Workbench](../knowledgebase/plugins/knowledge-workbench/knowledge-workbench-view.provider.ts) does. The [platform](../../../server/src/view-extension/view-extension.permission.service.ts) enforces this restriction during discovery and direct access. Omitting the field leaves all other authorization checks in place.

For a public project, `POST /api/view-hosts/project/:id/views/:viewKey/actions/:actionKey` requires all three conditions below.

- The project policy permits the query.
- The host includes the action in `readActions`.
- The current manifest declares a JSON `invoke` action with `requiredHostAccess: 'read'`.

GET data parameters cannot invoke an action.

On `project.content`, a system provider opts in its View and each read separately through [manifest declarations](../../../../docs/en/architecture/resource-authorization.mdx#authorizing-a-plugin-view). [ProjectPluginReads](project-plugin-reads.ts) derives scoped keys for the authorization service. The policy source can deny individual operations. The host rechecks the loader source, active manifest, permissions and resource selector before dispatch. A published document selector applies only to the selected resource during that action.

Before running a query, the [project host](../view-extension/hosts/project-view-access.ts) rechecks `isPublic`, project status, tenant, organization, project ID, and View. The grant is available to domain services only during that call. The host clears it on success or error. For a new resource, declare allowed actions in its policy, bind the scope in the host, and keep resource checks in the domain service.

## Calling the authorization service

In this example, `access` comes from a fresh project ACL check for the current caller. Background jobs must restore the execution identity and retrieve current access information before authorizing an action. The project module can reuse [projectMemberActions](project-member-actions.ts) to check several member permissions at once.

```ts
const target = {
    subject: user,
    resource: { kind: 'project', projectId },
    context: { organizationId, access: new ProjectMembership(user.id, access) }
} as const

const decision = await authorization.authorize({ ...target, action: 'task.read' })
const capabilities = await authorization.evaluateMany({
    ...target,
    actions: ['task.update', 'pipeline.execute']
})
await authorization.assertAllowed({ ...target, action: 'task.update' })
```

- `authorize` returns one decision. Check `decision.allowed` before proceeding.
- `evaluateMany` returns booleans keyed by action name. The UI can use them to enable controls.
- Call `assertAllowed` immediately before a write. It throws `ForbiddenException` on denial.

Return only the booleans or allowed action names the client needs. Keep internal authorization objects on the server.

## Code policies and optional data sources

The [host](ai-authorization.ts) explicitly registers policies decorated with `@ResourcePolicy(kind)` through `AuthorizationModule.forRoot`. A missing or duplicate resource type prevents startup. A decorator alone cannot register a plugin policy. The current deployment uses code policies only.

To add database rules, implement [PolicySource.load](../../../server/src/authorization/policy-source.ts) and pass `{ imports: [StorageModule], source: DatabasePolicySource }` as the second argument to `AuthorizationModule.forRoot`. Once connected, the data source can restrict `file.download` for a specific project without a code change. Adding resource types or actions, or expanding what a code policy permits, still requires a code change.

- **Scope.** Load a complete `PolicySet` for the tenant, organization, resource type, and resource ID. Each rule has an `action` and an `effect`, with optional `role` and `subjectId` filters. Omitting a filter leaves that dimension unrestricted. The service loads rules at most once per batch.
- **Precedence.** Rules can only narrow access allowed by code policies and ACLs. A matching `deny` takes precedence over `allow`. Rules cannot execute scripts, grant additional endpoint permissions, or turn public reads into writes.
- **Rollout.** Populate rules before enabling the source. Every resource handled by that service instance will require a matching allow rule. Empty, invalid, or incorrectly scoped results deny access. A storage outage fails the request. Each new authorization call reads the rules again. Decisions are never cached across requests.

Regression coverage includes [platform authorization](../../../server/src/authorization/authorization.service.spec.ts), [project policy](project.policy.spec.ts), [member HTTP requests](../xpert-project/guards/project-permission.http.spec.ts), and [visitor HTTP requests](../ai/public-project-view.http.spec.ts).
