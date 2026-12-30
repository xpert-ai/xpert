import { ProjectPluginReads } from './project-plugin-reads'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ForbiddenException, Injectable, Optional } from '@nestjs/common'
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
    PublicPluginViews,
    ResourcePolicy,
    ViewOperations
} from '@xpert-ai/server-core'
import type { XpertProjectAccess } from '../xpert-project/services/project-access.service'
import {
    canProjectAction,
    isProjectAction,
    isProjectMemberRole,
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

/** Project actions that require a verified Assistant-to-Project runtime binding. */
export const ProjectOperations = {
    UseAssistantRuntime: 'project.assistant.runtime.read' as const
}

type ProjectRuntimeRole = XpertProjectAccess['role'] | 'visitor'
type ProjectRuntimeProject = Pick<
    XpertProjectAccess['project'],
    'id' | 'tenantId' | 'organizationId' | 'status' | 'isPublic'
>

/** Domain facts resolved before the Project policy grants Assistant runtime access. */
export class ProjectAssistantRuntimeAccess {
    constructor(
        readonly subjectId: string,
        readonly assistantId: string,
        readonly project: ProjectRuntimeProject,
        readonly role: ProjectRuntimeRole,
        readonly workbench?: ProjectPluginReads
    ) {}
}

/** Only constructed after resolving the current actor's project ACL. */
export class ProjectMembership {
    constructor(
        readonly userId: string,
        readonly access: {
            role: XpertProjectAccess['role']
            pluginReads?: ProjectPluginReads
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
        readonly overview: boolean,
        readonly plugins: ProjectPluginReads
    ) {}
}

// The guard keeps this request-local scope on the authorization decision. It never enters the project response.
interface ProjectGrant extends ResourceGrant {
    pluginReads?: ProjectPluginReads
}

export function currentProjectPluginReads() {
    const grant = getRequestAuthorization(RequestContext.currentRequest())?.grant
    return grant && 'pluginReads' in grant && grant.pluginReads instanceof ProjectPluginReads
        ? grant.pluginReads
        : ProjectPluginReads.empty
}

@Injectable()
@ResourcePolicy('project')
export class ProjectPolicy implements ResourceAccessPolicy {
    constructor(@Optional() private readonly catalog?: PublicPluginViews) {}

    async resolve({ subject, resource, action, context }: AuthorizationInput): Promise<ProjectGrant | undefined> {
        if (resource.kind !== 'project' || !('projectId' in resource) || !resource.projectId) return
        const { projectId } = resource
        if (!context.http && context.access instanceof ProjectAssistantRuntimeAccess) {
            const access = context.access
            if (
                action !== ProjectOperations.UseAssistantRuntime &&
                (!isPublicVisitorSession(subject) || !access.workbench?.allows(action))
            )
                return
            if (
                access.subjectId !== subject.id ||
                access.project.id !== projectId ||
                !access.assistantId.trim() ||
                access.project.tenantId !== subject.tenantId ||
                (access.project.organizationId ?? null) !== context.organizationId ||
                access.project.status === 'archived'
            )
                return

            if (isPublicVisitorSession(subject)) {
                if (
                    access.role !== 'visitor' ||
                    (subject.clientSecretBindingType === SecretTokenBindingType.PUBLIC_WORKBENCH &&
                        (subject.grantSource?.kind !== 'project' || subject.grantSource.projectId !== projectId)) ||
                    !access.project.isPublic ||
                    access.project.status !== 'active' ||
                    subject.resourceScope?.kind !== 'assistant' ||
                    subject.resourceScope.xpertId !== access.assistantId ||
                    subject.requestedOrganizationId !== context.organizationId
                )
                    return
            } else if (access.role === 'visitor') {
                return
            }

            return { resourceId: projectId, role: access.role }
        }
        if (!isPublicVisitorSession(subject)) {
            const membership = context.access
            if (!(membership instanceof ProjectMembership) || membership.userId !== subject.id) return
            const { role, project, command } = membership.access
            if (
                !project?.status ||
                project.id !== projectId ||
                project.tenantId !== subject.tenantId ||
                (project.organizationId ?? null) !== context.organizationId ||
                !(isProjectAction(action)
                    ? canProjectAction({ role, archived: project.status === 'archived', command }, action)
                    : isProjectMemberRole(role) && membership.access.pluginReads?.allows(action))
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
            if (!(access instanceof VisitorViewScope)) return
            if (access.plugins.allows(action)) return { resourceId: projectId, role: 'visitor' }
            if (!isProjectAction(action)) return
            if (access.overview && canProjectAction({ role: 'visitor' }, action))
                return { resourceId: projectId, role: 'visitor' }
            if (access.viewKeys.some((viewKey) => canProjectAction({ role: 'visitor', viewKey }, action)))
                return { resourceId: projectId, role: 'visitor' }
            return
        }

        const { method, params, headerNames, queryKeys } = context.http
        const pluginReads = (key?: string) =>
            ProjectPluginReads.load(
                this.catalog,
                {
                    hostType: 'project',
                    hostId: projectId,
                    tenantId: subject.tenantId,
                    userId: subject.id,
                    organizationId: context.organizationId,
                    locale: RequestContext.getLanguageCode()
                },
                key
            )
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
                ...(action === projectOverviewAction && { pluginReads: await pluginReads() }),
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
        let plugins: ProjectPluginReads | undefined
        if (!matches) {
            if (action === ViewOperations.ListSlot) {
                if (params.slot !== 'project.content') return
                plugins = await pluginReads()
                if (!plugins.views.size) return
            } else {
                if (!params.viewKey || projectViewActions.some((view) => view.viewKey === params.viewKey)) return
                plugins = await pluginReads(params.viewKey)
                const view = plugins.views.get(params.viewKey)
                if (
                    !view ||
                    (action === ViewOperations.ExecuteAction &&
                        (!params.actionKey || !view.actions.has(params.actionKey)))
                )
                    return
            }
        }
        return {
            ...(plugins && { pluginReads: plugins }),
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
    const plugins = currentProjectPluginReads()
    const access = new VisitorViewScope(
        views.map((view) => view.viewKey),
        decision.action === projectOverviewAction,
        plugins
    )
    const allowed = await authorization.evaluateMany({
        subject,
        resource,
        actions: [...viewActions, ...plugins.permissions, ...(access.overview ? ['conversation.read' as const] : [])],
        context: { organizationId: RequestContext.getOrganizationId() ?? null, access }
    })
    return {
        views: [
            ...visitorProjectViews(allowed).filter((view) => access.viewKeys.includes(view.viewKey)),
            ...plugins.visible(allowed)
        ],
        allowedActions: access.overview && allowed['conversation.read'] ? ['conversation.read'] : []
    }
}
