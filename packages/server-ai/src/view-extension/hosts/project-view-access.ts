import { ProjectPluginReads, pluginReadKey } from '../../authorization/project-plugin-reads'
import {
    isProjectMemberRole,
    projectViewActions,
    viewActions
} from '../../xpert-project/services/project-action.policy'
import { AIPermissionsEnum, type XpertViewHostContext, type XpertViewHostAccessLevel } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type {
    PublicPluginViews,
    RestrictedViewAccess,
    ViewAuthorization,
    ViewHostAccess,
    ViewHostPermissions,
    AuthorizationService
} from '@xpert-ai/server-core'
import { configurationHostState } from '../../authorization/project-configuration-access'
import { projectMemberActions } from '../../authorization/project-member-actions'
import { authorizedVisitorAccess, currentProjectPluginReads } from '../../authorization/project.policy'
import { ForbiddenException } from '@nestjs/common'
import { withProjectViewRead, type ProjectReadAudience } from '../../xpert-project/services/project-view-read-access'
import type { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'

export async function resolveProjectViewAccess(
    context: XpertViewHostContext,
    authorization: ViewAuthorization | undefined,
    findPublicProject: XpertProjectAccessService['findPublicProject'],
    policy: Pick<AuthorizationService, 'evaluateMany'>
): Promise<ViewHostAccess> {
    if (!authorization) return { mode: 'standard' }
    const principal = RequestContext.currentApiPrincipal()
    if (
        context.hostType !== 'project' ||
        !context.organizationId ||
        authorization.permission !== AIPermissionsEnum.XPERT_PROJECT_VIEW ||
        authorization.resourceId !== context.hostId ||
        principal?.resourceScope?.kind !== 'project' ||
        principal.resourceScope.projectId !== context.hostId ||
        authorization.role !== 'visitor'
    )
        return { mode: 'denied' }

    const { views } = await authorizedVisitorAccess(policy, context.hostId)
    const plugins = currentProjectPluginReads()
    const { hostId: projectId, tenantId, organizationId, userId } = context
    const bindings = views.map((view) => ({ ...view, plugin: plugins.views.get(view.viewKey) }))
    return {
        mode: 'restricted',
        hostState: configurationHostState(views),
        views: bindings,
        async withRead(viewKey, invoke, operation) {
            const row = await findPublicProject(projectId, { tenantId, organizationId })
            if (
                !row?.ownerId ||
                row.projectId !== projectId ||
                row.organizationId !== organizationId ||
                row.tenantId !== tenantId
            )
                throw new ForbiddenException()
            return dispatchVisitorRead(
                { projectId, tenantId, organizationId, userId, ownerId: row.ownerId },
                bindings,
                viewKey,
                invoke,
                operation
            )
        }
    }
}

/** Scope the read to the dispatch, including the exact document selector approved by the host. */
export function dispatchVisitorRead<T>(
    scope: ProjectReadAudience,
    views: RestrictedViewAccess['views'],
    viewKey: string,
    invoke: () => Promise<T>,
    operation?: Parameters<RestrictedViewAccess['withRead']>[2]
) {
    const view = views.find((view) => view.viewKey === viewKey)
    if (!view || (operation && !view.readActions.includes(operation.actionKey))) throw new ForbiddenException()
    const plugin = view.plugin
    const selector = operation && plugin?.actions.get(operation.actionKey)
    const input = operation?.input
    const resourceId = selector && input && Object.hasOwn(input, selector.idField) ? input[selector.idField] : null
    if (selector && (typeof resourceId !== 'string' || !resourceId)) throw new ForbiddenException()
    return withProjectViewRead(
        {
            ...scope,
            viewKey,
            readActions: view.readActions,
            actionKey: operation?.actionKey,
            document:
                plugin && selector && typeof resourceId === 'string'
                    ? {
                          resourceId,
                          systemPlugin: plugin.systemPlugin,
                          sourceProvider: selector.sourceProvider,
                          modelKey: selector.modelKey
                      }
                    : undefined
        },
        invoke
    )
}

// Only resolved member contexts reach this hook. Both a Project and an Assistant may host the same View.
export async function projectHostPermissions(
    context: XpertViewHostContext,
    policy: Pick<AuthorizationService, 'evaluateMany'>,
    catalog?: PublicPluginViews
): Promise<ViewHostPermissions | undefined> {
    const scope = context.runtimeScope
    if (!scope?.projectId) return
    const { projectId, project, projectAccess: access } = scope
    const status = project?.status
    const subject = RequestContext.currentUser()
    if (
        !access?.canRead ||
        !isProjectMemberRole(access.role) ||
        project?.id !== projectId ||
        (status !== 'active' && status !== 'archived' && status !== 'deprecated') ||
        !subject ||
        subject.id !== context.userId ||
        subject.tenantId !== context.tenantId ||
        (RequestContext.getOrganizationId() ?? null) !== (context.organizationId ?? null)
    )
        throw new ForbiddenException()
    const pluginReads = await ProjectPluginReads.load(catalog, { ...context, hostType: 'project', hostId: projectId })
    const allowed = await projectMemberActions(
        policy,
        { projectId, actor: context },
        {
            role: access.role,
            pluginReads,
            project: {
                id: projectId,
                status,
                tenantId: context.tenantId,
                organizationId: context.organizationId ?? undefined
            }
        },
        [...viewActions, ...pluginReads.permissions]
    )
    const levels: XpertViewHostAccessLevel[] = ['read']
    if (access.canEdit) levels.push('edit')
    if (access.canManage) levels.push('manage')
    return {
        levels,
        scopeKey: projectId,
        activatesResource: (manifest) => manifest.activation?.projectResource === true,
        cacheKey: JSON.stringify([access, allowed]),
        allows(viewKey, actionKey) {
            const plugin = pluginReads.views.get(viewKey)
            if (plugin)
                return (
                    allowed[pluginReadKey(plugin)] === true &&
                    (!actionKey || !plugin.actions.has(actionKey) || allowed[pluginReadKey(plugin, actionKey)] === true)
                )
            const view = projectViewActions.find((view) => view.viewKey === viewKey)
            if (!view) return true
            if (!allowed[view.read]) return false
            const action = actionKey && view.operations.get(actionKey)
            return !action || allowed[action] === true
        }
    }
}
