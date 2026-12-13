import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ForbiddenException, Injectable } from '@nestjs/common'
import {
    AIPermissionsEnum,
    SecretTokenBindingType,
    XPERT_VIEW_PROJECT_ID_HEADER,
    XPERT_VIEW_CONVERSATION_ID_HEADER
} from '@xpert-ai/contracts'
import {
    isPublicVisitorSession,
    getRequestAuthorization,
    type AuthorizationInput,
    type AuthorizationService,
    type ResourceAccessPolicy,
    type ResourceGrant,
    type ActionKey,
    ResourcePolicy,
    ViewOperations
} from '@xpert-ai/server-core'
import type { XpertProjectAccess } from '../xpert-project/services/project-access.service'
import {
    canProjectAction,
    isProjectAction,
    projectOverviewAction,
    visitorReadActions,
    visitorProjectViews,
    viewActions,
    projectViewActions,
    canReadSharedProjectView
} from '../xpert-project/services/project-action.policy'

const visitorReads = new Set<ActionKey>([
    ViewOperations.ListSlot,
    ViewOperations.ReadManifest,
    ViewOperations.ReadEntry,
    ViewOperations.ReadData
])

/** A scoped credential cannot borrow the project memberships of its backing communication user. */
export function canResolveProjectMembership() {
    return !isPublicVisitorSession(RequestContext.currentApiPrincipal())
}

/** Only constructed after resolving the current actor's project ACL. */
export class ProjectMembership {
    constructor(
        readonly userId: string,
        readonly access: {
            role: XpertProjectAccess['role']
            /** Set only by the command handler after the runtime binding has passed assertEdit. */
            command?: 'task.update'
            project: Pick<XpertProjectAccess['project'], 'id' | 'tenantId' | 'organizationId' | 'status'>
        }
    ) {}
}

// Only the authorized endpoint can establish which Views may participate in the domain check.
class VisitorViewScope {
    constructor(
        readonly viewKeys: readonly string[],
        readonly overview: boolean
    ) {}
}

@Injectable()
@ResourcePolicy('project')
export class ProjectPolicy implements ResourceAccessPolicy {
    resolve({ subject, resource, action, context }: AuthorizationInput): ResourceGrant | undefined {
        if (resource.kind !== 'project' || !('projectId' in resource) || !resource.projectId) return
        const { projectId } = resource
        if (!isPublicVisitorSession(subject)) {
            const membership = context.access
            if (
                !(membership instanceof ProjectMembership) ||
                membership.userId !== subject.id ||
                !isProjectAction(action)
            )
                return
            const { role, project, command } = membership.access
            if (
                !project?.status ||
                project.id !== projectId ||
                project.tenantId !== subject.tenantId ||
                (project.organizationId ?? null) !== context.organizationId ||
                !canProjectAction({ role, archived: project.status === 'archived', command }, action)
            )
                return
            return { resourceId: projectId, role }
        }

        if (
            subject.clientSecretBindingType !== SecretTokenBindingType.PUBLIC ||
            subject.resourceScope !== resource ||
            !context.organizationId ||
            subject.requestedOrganizationId !== context.organizationId
        )
            return

        if (!context.http) {
            const access = context.access
            if (!(access instanceof VisitorViewScope) || !isProjectAction(action)) return
            if (access.overview && canProjectAction({ role: 'visitor' }, action))
                return { resourceId: projectId, role: 'visitor' }
            if (access.viewKeys.some((viewKey) => canProjectAction({ role: 'visitor', viewKey }, action)))
                return { resourceId: projectId, role: 'visitor' }
            return
        }

        const { method, params, headerNames, queryKeys } = context.http
        const read = method === 'GET' || method === 'HEAD'
        if (action === projectOverviewAction || action === 'conversation.read') {
            if (!read || context.http.endpointPermission !== AIPermissionsEnum.XPERT_PROJECT_VIEW) return
            if (action === projectOverviewAction) {
                // The project guard also checks the query value against this credential.
                if (queryKeys.length !== 1 || queryKeys[0] !== 'projectId') return
            } else if (params.id !== projectId || queryKeys.length || !canProjectAction({ role: 'visitor' }, action)) {
                return
            }
            return {
                resourceId: projectId,
                role: 'visitor',
                permission: AIPermissionsEnum.XPERT_PROJECT_VIEW,
                cacheControl: 'no-store'
            }
        }
        if (
            (!visitorReads.has(action) && action !== ViewOperations.ExecuteAction) ||
            params.hostType !== 'project' ||
            params.hostId !== projectId ||
            (action === ViewOperations.ExecuteAction ? method !== 'POST' : !read) ||
            headerNames.includes(XPERT_VIEW_PROJECT_ID_HEADER) ||
            headerNames.includes(XPERT_VIEW_CONVERSATION_ID_HEADER) ||
            queryKeys.some((key) => action !== ViewOperations.ReadData || key !== 'parameters')
        )
            return

        const matches = projectViewActions.some(
            (view) =>
                (action === ViewOperations.ListSlot ? view.slot === params.slot : view.viewKey === params.viewKey) &&
                canReadSharedProjectView(view.slot, view.viewKey) &&
                (action !== ViewOperations.ExecuteAction ||
                    (!!params.actionKey && visitorReadActions(view.viewKey).includes(params.actionKey)))
        )
        if (!matches) return
        return {
            resourceId: projectId,
            role: 'visitor',
            permission: AIPermissionsEnum.XPERT_PROJECT_VIEW,
            sharedEndpointPermission: AIPermissionsEnum.CHAT_VIEW,
            cacheControl: 'no-store'
        }
    }
}

/** Recheck the exact request grant before selecting a restricted project projection. */
export function projectReadScope(
    projectId: string | undefined,
    action: typeof projectOverviewAction | 'conversation.read'
) {
    const principal = RequestContext.currentApiPrincipal()
    if (isPublicVisitorSession(principal)) {
        const decision = getRequestAuthorization(RequestContext.currentRequest())
        if (
            !projectId ||
            decision?.subject !== principal ||
            decision.action !== action ||
            decision.grant.resourceId !== projectId ||
            decision.resource?.kind !== 'project' ||
            decision.resource.projectId !== projectId ||
            principal.tenantId !== RequestContext.currentTenantId() ||
            !principal.requestedOrganizationId ||
            principal.requestedOrganizationId !== RequestContext.getOrganizationId()
        )
            throw new ForbiddenException()
        return { projectId, tenantId: principal.tenantId, organizationId: principal.requestedOrganizationId }
    }
    return null
}

export async function authorizedVisitorAccess(
    authorization: Pick<AuthorizationService, 'evaluateMany'>,
    projectId: string
) {
    const subject = RequestContext.currentApiPrincipal()
    const resource = subject?.resourceScope
    const decision = getRequestAuthorization(RequestContext.currentRequest())
    if (
        !isPublicVisitorSession(subject) ||
        resource?.kind !== 'project' ||
        resource.projectId !== projectId ||
        decision?.subject !== subject ||
        decision.grant.resourceId !== projectId ||
        decision.grant.permission !== AIPermissionsEnum.XPERT_PROJECT_VIEW
    )
        throw new ForbiddenException()

    const views = projectViewActions.filter((view) => {
        if (decision.action === projectOverviewAction) return true
        if (decision.action === ViewOperations.ListSlot) return decision.params.slot === view.slot
        return (
            (visitorReads.has(decision.action) || decision.action === ViewOperations.ExecuteAction) &&
            decision.params.viewKey === view.viewKey
        )
    })
    const access = new VisitorViewScope(
        views.map((view) => view.viewKey),
        decision.action === projectOverviewAction
    )
    const allowed = await authorization.evaluateMany({
        subject,
        resource,
        actions: access.overview ? [...viewActions, 'conversation.read'] : viewActions,
        context: { organizationId: RequestContext.getOrganizationId() ?? null, access }
    })
    return {
        views: visitorProjectViews(allowed),
        allowedActions: access.overview && allowed['conversation.read'] ? ['conversation.read'] : []
    }
}
