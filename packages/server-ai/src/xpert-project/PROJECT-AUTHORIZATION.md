# Project authorization guide

Buttons, keyboard shortcuts, iframes, and direct HTTP requests all use the same project actions. The [authorization service](../authorization/README.md) calls the [project policy](../authorization/project.policy.ts) with the current credential or verified membership. The policy applies the [action and View mappings](services/project-action.policy.ts). The UI uses grants for the current resource only. The server checks each request again.

## Project actions

| Action                                      | Member requirements                                         | Public visitor access                                                 | What the UI checks                                                          |
| ------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `task.read`                                 | Project read access                                         | Task timeline and registered pipeline queries                         | Authorized View and query actions                                           |
| `task.update`                               | Edit access to an unarchived project                        | Denied                                                                | `canEditPlan` and the specific action, such as `change`                     |
| `pipeline.execute`                          | Edit access to an unarchived project                        | Denied                                                                | Specific action, current round's `permissions.canEdit`, and execution state |
| `file.read`, `file.download`                | Read access to the project volume                           | Project files View only                                               | `canList` and `canRead`                                                     |
| `file.upload`, `file.update`, `file.delete` | Edit access to an unarchived project                        | Denied                                                                | `canWrite`, `canDelete`, and file-specific restrictions                     |
| `conversation.read`                         | Project read access and permission to query conversations   | Ordinary project conversations and visible text on the current branch | `capabilities.canRead` for members or `allowedActions` for visitors         |
| `project.configuration.read`                | Project read access                                         | Summaries of experts, member roles, skills, and automations           | Configuration View and visible sections                                     |
| `project.configuration.update`              | Project edit access and the role required for the operation | Denied                                                                | `canEdit`, `canManage`, `isOwner`, and the specific action                  |

These are minimum requirements. Domain services still check task revisions, historical pipeline rounds, enabled commands, management privileges, file ownership, path boundaries, and conversation visibility. The runtime authorization service verifies the binding of an executing Assistant. Public Assistant chat permissions and project sharing are independent.

## Public read-only access

The `isPublic` flag defaults to `false`. Only the project owner, signed in to the current organization, can change this flag by sending a boolean to `PUT /api/xpert-project/:id`. Newly created, copied, and imported projects start private. Public access requires an `active` project with a valid tenant, organization, and owner.

**Review the project before making it public.** Anyone who knows the project ID can view the authorized content. This includes ordinary conversations already in the project and those added later. [Text redaction](../shared/redact-sensitive-text.ts) covers only recognizable sensitive data. Free text and downloadable files may still contain private information.

### How the page selects an identity

The [route guard](../../../../apps/cloud/src/app/features/project/project-access.guard.ts) selects the identity before loading project details. The page uses visitor credentials when there is no sign-in token or the URL includes `access=public`. The website uses `/project/:id?access=public` for both the iframe and the new window. The timeline URL is `/project/:id/timeline?access=public`.

Even in a signed-in browser, the [visitor session service](../../../../apps/cloud/src/app/@core/services/public-project-session.service.ts) requests a separate credential. If that request fails, the page never falls back to the member session. The URL parameter only selects the access mode. The server always verifies that the project is public before granting visitor access.

### What visitors can read

1. **Session.** The [session endpoint](project-session.controller.ts) at `POST /api/xpert-project/:id/session` issues only a credential bound to the current project, tenant, and organization. It expires after 10 minutes. The page keeps it in memory.
2. **Overview.** `GET /api/xpert-project/overview?projectId=…` uses the existing overview controller. The visitor needs `project.overview.read`, and the project ID must match the credential. The response contains the [overview summary](services/project-overview.ts), authorized `views`, and project-level `allowedActions`. Each View lists its permitted read-only queries in `readActions`.
3. **Tasks and files.** Tasks, files, and configuration reuse the existing Views. Tasks and files support registered read-only queries through the existing action endpoint. Visitors cannot upload, edit, execute pipelines, or access drafts. The [file service](services/project-workspace-files.service.ts) excludes the root-level `project.md` file and `skills/` directory from visitor access, including directory listings and archives.
4. **Conversations.** The [list and transcript queries](services/project-conversations.ts) independently verify the project, tenant, organization, and public status. Direct transcript requests also verify that the conversation belongs to the project. Visitors receive only visible message text along the current thread path. The response excludes attachments, tool calls, reasoning, and execution details. Visitors cannot send messages or manage conversations.
5. **Configuration.** The [configuration summary](configuration/runtime/project-configuration-summary.ts) returns display fields only. Members appear by role only. Visitors cannot invoke configuration actions or see project instructions, connection credentials, automation prompts, or edit forms. Member edits, management operations, and owner-only actions still require [configuration authorization](../authorization/project-configuration-access.ts) and the corresponding resource checks.

### Changing or revoking access

Visibility changes use the same update endpoint as ordinary edits. The server updates only the submitted fields. When changing `isPublic`, it also matches the tenant, organization, project, owner, and project status in the update. Other edits and relationship synchronization cannot overwrite the flag with a previously read value.

Turning off public access blocks the next visitor request. Turning it back on reuses the same URL and restores access for any unexpired credentials. Revocation cannot recall content that visitors have already read or downloaded.

## How the host authorizes View actions

The platform verifies the endpoint and the bound resource first. The [project host](../view-extension/hosts/project-view-access.ts) then selects the access path.

- **Members.** When a member opens a project or an Assistant bound to it, the host calls `AuthorizationService.evaluateMany` using the current project ACL. Discovery, manifest retrieval, and direct invocation all check permissions. Member cache entries are isolated by authorization result.
- **Public visitors.** The host restricts slots, Views, and actions to the request grant. It rechecks project visibility and ownership before invoking the provider. Restricted reads bypass member caches. The host clears the [read scope](services/project-view-read-access.ts) when the call ends.

For example, `view.action.execute` grants access only to the action endpoint. The files View also requires `file.read`, and a download additionally requires `file.download`. A policy that denies downloads still applies when a caller invokes the action directly.

## How pages and components use grants

[ProjectAccessContext](../../../../apps/cloud/src/app/features/project/project-access.ts) checks the member access summary or the visitor's `views` and `allowedActions` from the overview. Even after the router admits a page, the page must wait for the corresponding grant before loading data.

Components use `can(action)` to check server grants. Unknown actions and missing grants return `false`. The task and file components share [createViewPermissions](../shared/view-permissions.ts).

The [configuration plugin](plugins/project-configuration/remote-components/project-configuration/src/permissions.ts) maps permission fields from `ProjectConfigurationOverview` to actions locally, keeping the plugin independent of host source code. Editing requires `canEdit`. Management also requires `canManage`. Ownership transfer and deletion require both flags plus `isOwner`. Summary mode disables all four operations. The `hostState.projectConfigurationSections` field controls which sections appear. The server independently verifies permission to read the summary.

## Example of a task update

1. Keep the existing project permissions on the [task endpoint](project-task-graph.controller.ts) and declare `@RequireProjectAction('task.update')`. Install the [project guard](guards/project.guard.ts) explicitly. The decorator supplies metadata only. The guard resolves access for the current tenant, organization, project, and caller.
2. Map `change` to that action in the [View provider](views/project-tasks.provider.ts). The platform filters the manifest using `requiredHostAccess` and checks the current manifest again on invocation. The domain service verifies write access, resource ownership, and revision.
3. The [task graph](services/project-task-graph.service.ts) returns `canEditPlan`. The [task permission check](remote-components/project-tasks/src/permissions.ts) requires that flag to be `true` and the current manifest to include `change`. Components call `taskPermissions(graph).can('task.update')`. The [request bridge](remote-components/project-tasks/src/bridge.ts) checks the manifest again before sending the request.
4. Visitors lack `task.update`. The project policy rejects a direct request for `change` even if the caller bypasses the UI. New actions are closed to visitors by default.

## Extending the model and testing changes

- Define a separate action for each operation that can be granted or revoked independently. Several controls can share one action. Check resource state as well. For example, historical pipeline rounds are read-only.
- Reuse server grants. The current file descriptor uses `canRead` for both reading and downloading, and `canWrite` for both saving and uploading. Review the contract before exposing separate controls. Clients should never infer roles or parse tokens to make authorization decisions.
- Clear previous grants when switching projects, organizations, or accounts. Before applying an asynchronous response, verify that the resource and permissions still match. The server rejects subsequent requests after revocation, but previously downloaded data remains with the recipient.
- Extend the [policy matrix tests](services/project-action.policy.spec.ts), [member HTTP tests](guards/project-permission.http.spec.ts), [visitor HTTP tests](../ai/public-project-view.http.spec.ts), and [frontend request tests](remote-components/project-tasks/src/pipeline/view-access.spec.ts). Cover missing grants, permission downgrades, archived projects, requests for another project or the wrong View, revocation, direct invocation, and successful operations.
