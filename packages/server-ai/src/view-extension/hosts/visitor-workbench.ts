import { isDeepStrictEqual } from 'node:util'
import { ForbiddenException } from '@nestjs/common'
import { AGENT_WORKBENCH_SLOT, type XpertViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    currentViewVisitor,
    getRequestAuthorization,
    ViewOperations,
    type PublicPluginViews,
    type AuthorizationService,
    type RestrictedViewAccess
} from '@xpert-ai/server-core'
import { ProjectPluginReads } from '../../authorization/project-plugin-reads'
import { ProjectAssistantRuntimeAccess } from '../../authorization/project.policy'
import type { XpertProjectAccess } from '../../xpert-project/services/project-access.service'
import { dispatchVisitorRead } from './project-view-access'

/** Only the project selected for this published Assistant may contribute public reads.
 * No Project session, member runtime, workspace or execution identity is created. */
export async function resolveVisitorWorkbench(
    context: XpertViewHostContext,
    projectId: string,
    catalog: PublicPluginViews,
    policy: Pick<AuthorizationService, 'evaluateMany'>,
    resolve: () => Promise<{
        project: XpertProjectAccess['project']
        features: string[]
        projectOptions?: Array<{
            id: string
            name?: string | null
            applicationKey?: string | null
            projectTypeKey?: string | null
        }>
    }>
): Promise<RestrictedViewAccess> {
    const subject = currentViewVisitor()
    const decision = getRequestAuthorization(RequestContext.currentRequest())
    const { hostId: assistantId, tenantId, organizationId, userId } = context
    if (
        !subject ||
        subject.resourceScope?.kind !== 'assistant' ||
        subject.resourceScope.xpertId !== assistantId ||
        context.hostType !== 'agent' ||
        !organizationId ||
        subject.id !== userId ||
        subject.tenantId !== tenantId ||
        subject.requestedOrganizationId !== organizationId ||
        decision?.subject !== subject ||
        decision.grant.role !== 'visitor' ||
        decision.params.hostType !== 'agent' ||
        decision.params.hostId !== assistantId
    )
        throw new ForbiddenException()
    const { action, params } = decision
    const list = action === ViewOperations.ListSlot
    if (
        list
            ? params.slot !== AGENT_WORKBENCH_SLOT
            : !params.viewKey ||
              !(
                  action === ViewOperations.ReadManifest ||
                  action === ViewOperations.ReadEntry ||
                  action === ViewOperations.ReadData ||
                  action === ViewOperations.ExecuteAction
              )
    )
        throw new ForbiddenException()

    const check = async () => {
        const { project, features, projectOptions } = await resolve()
        if (
            project.id !== projectId ||
            !project.ownerId ||
            project.tenantId !== tenantId ||
            project.organizationId !== organizationId ||
            !project.isPublic ||
            project.status !== 'active'
        )
            throw new ForbiddenException()
        const hostState: Record<string, unknown> = { publicProjectId: project.id }
        if (project.name || projectOptions?.length) {
            hostState.publicProjectName = project.name
            hostState.publicProjectOptions = [
                ...(projectOptions ?? []).map((item) => ({
                    id: item.id,
                    name: item.name ?? item.id,
                    ...(item.applicationKey ? { applicationKey: item.applicationKey } : {}),
                    ...(item.projectTypeKey ? { projectTypeKey: item.projectTypeKey } : {})
                }))
            ]
        }
        const presentation = {
            hostState,
            capabilities: { features }
        }
        const plugins = await ProjectPluginReads.workbench(
            catalog,
            context,
            presentation,
            list ? undefined : params.viewKey
        )
        const allowed = await policy.evaluateMany({
            subject,
            resource: { kind: 'project', projectId },
            actions: [...plugins.permissions],
            context: {
                organizationId,
                access: new ProjectAssistantRuntimeAccess(userId, assistantId, project, 'visitor', plugins)
            }
        })
        const views = plugins.visible(allowed).flatMap((view) => {
            const plugin = plugins.views.get(view.viewKey)
            return plugin ? [{ ...view, plugin }] : []
        })
        if (!views.length) throw new ForbiddenException()
        if (!list) {
            const view = views.find((item) => item.viewKey === params.viewKey)
            if (
                !view ||
                (action === ViewOperations.ExecuteAction &&
                    (!params.actionKey || !view.readActions.includes(params.actionKey)))
            )
                throw new ForbiddenException()
        }
        return { views, presentation, authorizedScope: { projectId: project.id }, ownerId: project.ownerId }
    }
    const { views, presentation, authorizedScope, ownerId } = await check()
    return {
        mode: 'restricted',
        ...presentation,
        authorizedScope,
        views,
        async withRead(viewKey, invoke, operation) {
            if (params.viewKey !== viewKey || params.actionKey !== operation?.actionKey) throw new ForbiddenException()
            const binding = views.find((view) => view.viewKey === viewKey)
            if (!binding) throw new ForbiddenException()
            const result = await dispatchVisitorRead(
                { projectId, assistantId, tenantId, organizationId, userId, ownerId },
                views,
                viewKey,
                invoke,
                operation
            )
            const current = await check()
            // A replacement plugin or a different resource selector cannot inherit an in-flight read.
            const verified = current.views.find((view) => view.viewKey === viewKey)
            if (
                current.ownerId !== ownerId ||
                !verified ||
                binding.plugin.systemPlugin !== verified.plugin.systemPlugin ||
                (operation &&
                    !isDeepStrictEqual(
                        binding.plugin.actions.get(operation.actionKey),
                        verified.plugin.actions.get(operation.actionKey)
                    ))
            )
                throw new ForbiddenException()
            return result
        }
    }
}
