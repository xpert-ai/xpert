import { ProjectAssistantRuntimeAuthorizationService } from '../../authorization/project-assistant-runtime.service'
import { XpertProjectFeatureGuard } from '../../xpert-project/guards/project-feature.guard'
import { resolveVisitorWorkbench } from './visitor-workbench'
import { agentViewGrants } from './agent-view-grants'
import { projectHostPermissions } from './project-view-access'
import { agentViewFeatures } from './agent-view-features'
import { toProjectViewAccess } from '../../xpert-project/services/project-view-access'
import { t } from 'i18next'
import { assertAppPlatformUpload } from '../../shared/app-platform-resource-policy'
import { agentCapabilities } from '../../xpert/published-agent/agent-capabilities'
import {
    AIPermissionsEnum,
    UserType,
    AGENT_PROFILE_TABS_SLOT,
    AGENT_WORKBENCH_SLOT,
    IXpert,
    resolveRuntimeXpert,
    XpertResolvedViewHostContext,
    XpertViewActionRequest,
    XpertViewHostContext,
    XpertTypeEnum,
    XpertViewHostCapabilities,
    XpertViewHostState,
    XpertViewSlot,
    XpertViewRuntimeScope
} from '@xpert-ai/contracts'
import { AgentMiddlewareRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import {
    AuthorizationService,
    PublicPluginViews,
    type ViewAuthorization,
    type ViewHostAccess,
    ViewExtensionFileActionFile,
    ViewHostDefinition,
    ViewHostDefinitionContract,
    ViewHostResolution,
    type ViewHostPermissions,
    ViewHostResolutionOptions
} from '@xpert-ai/server-core'
import { authorizeAgentViewHost, currentViewActorAccess, assistantViewPermissions } from './agent-view-access'
import { normalizeUploadedFileName } from '@xpert-ai/server-common'
import { ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Repository } from 'typeorm'
import { XpertProfileIdentityService } from '../../xpert/profile/index'
import { XpertService } from '../../xpert/xpert.service'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { resolveXpertDataVolumeScope, VOLUME_CLIENT, VolumeClient, VolumeSubtreeClient } from '../../shared/volume'
import {
    describeExternalAssistantBinding,
    directExternalAssistantIds,
    safeExternalAssistantBinding
} from '../../xpert/shared/template/index'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { XpertProjectXpertBindingService } from '../../xpert-project/services/project-xpert-binding.service'
import { ResolveAssistantFileAccessCommand } from '../../xpert/assistant-files/commands/index'
import { ApplicationRuntimeService } from '../../plugin-resource/application-runtime/application-runtime.service'

@Injectable()
@ViewHostDefinition('agent')
export class AgentViewHostDefinition implements ViewHostDefinitionContract {
    @Inject(CommandBus)
    private readonly commandBus: CommandBus

    readonly hostType = 'agent'
    readonly slots: XpertViewSlot[] = [
        { key: AGENT_PROFILE_TABS_SLOT, mode: 'tabs', order: 30, manifestPolicy: { requireFeatureActivation: true } },
        { key: 'detail.sidebar', mode: 'sidebar', order: 0 },
        {
            key: AGENT_WORKBENCH_SLOT,
            mode: 'sections',
            order: 10,
            manifestPolicy: { requireFeatureActivation: true }
        }
    ]

    constructor(
        private readonly xpertService: XpertService,
        private readonly publishedXpertAccessService: PublishedXpertAccessService,
        private readonly agentMiddlewareRegistry: AgentMiddlewareRegistry,
        @InjectRepository(ChatConversation)
        private readonly conversationRepository: Repository<ChatConversation>,
        private readonly projectAccessService: XpertProjectAccessService,
        private readonly xpertBindingService: XpertProjectXpertBindingService,
        @Inject(VOLUME_CLIENT)
        private readonly volumeClient: VolumeClient,
        private readonly profileIdentity: XpertProfileIdentityService,
        @Inject(ApplicationRuntimeService)
        private readonly applicationRuntime: Pick<ApplicationRuntimeService, 'resolveInstallation'>,
        @Inject(AuthorizationService)
        private readonly authorization: Pick<AuthorizationService, 'evaluateMany'>,
        @Inject(QueryBus) private readonly queries: Pick<QueryBus, 'execute'>,
        @Optional() private readonly pluginViews?: PublicPluginViews,
        @Optional() private readonly projectRuntimeAuthorization?: ProjectAssistantRuntimeAuthorizationService,
        @Optional() private readonly projectFeature?: XpertProjectFeatureGuard
    ) {}

    async resolve(hostId: string, options?: ViewHostResolutionOptions) {
        const runtimeXpert = await this.loadRuntimeAssistant(hostId, options)
        return runtimeXpert ? this.describeRuntimeAssistant(runtimeXpert, options) : null
    }

    /** Server-only resolution; keep the graph out of the serializable View host context. */
    async resolveAuthorizedAssistant(context: XpertViewHostContext, options?: ViewHostResolutionOptions) {
        const xpert = await this.loadRuntimeAssistant(context.hostId, options)
        if (!xpert) throw new NotFoundException()
        const resolution = await this.describeRuntimeAssistant(xpert, options)
        if (!(await this.canRead(context, resolution, options))) throw new ForbiddenException()
        return { xpert, resolution }
    }

    async resolveViewAccess(
        context: XpertViewHostContext,
        authorization?: ViewAuthorization,
        options?: ViewHostResolutionOptions
    ): Promise<ViewHostAccess> {
        if (!authorization) return { mode: 'standard' }
        if (authorization.permission !== AIPermissionsEnum.CHAT_VIEW || authorization.resourceId !== context.hostId)
            return { mode: 'denied' }
        const { allowedSlots } = authorizeAgentViewHost(context.hostType, context.hostId)
        const scope = options?.runtimeScope
        if (!scope?.projectId) return { mode: 'standard', allowedSlots }
        const projectId = scope.projectId
        const projectAccess = this.projectRuntimeAuthorization
        if (
            options?.isDraft ||
            scope.groupId ||
            scope.conversationId ||
            !allowedSlots?.includes(AGENT_WORKBENCH_SLOT) ||
            !projectAccess ||
            !this.pluginViews
        )
            throw new ForbiddenException()
        return resolveVisitorWorkbench(context, projectId, this.pluginViews, this.authorization, async () => {
            if (!(await this.projectFeature?.isEnabled())) throw new ForbiddenException()
            const assistant = await this.loadRuntimeAssistant(context.hostId)
            if (
                !assistant ||
                assistant.tenantId !== context.tenantId ||
                assistant.organizationId !== context.organizationId
            )
                throw new ForbiddenException()
            const { project } = await projectAccess.assertAllowed(projectId, context.hostId)
            const projectOptions = (await projectAccess.listPublicProjects?.(context.hostId))?.flatMap((item) =>
                item.id
                    ? [
                          {
                              id: item.id,
                              name: item.name,
                              applicationKey: item.applicationKey,
                              projectTypeKey: item.projectTypeKey
                          }
                      ]
                    : []
            )
            return {
                project,
                projectOptions,
                features: agentCapabilities(assistant, this.agentMiddlewareRegistry).features
            }
        })
    }

    private async loadRuntimeAssistant(hostId: string, options?: ViewHostResolutionOptions) {
        const actorAccess = authorizeAgentViewHost('agent', hostId, options)
        const relations = ['agent', 'organization', 'workspace']
        const xpert = actorAccess.publishedOnly
            ? await this.publishedXpertAccessService.getAccessiblePublishedXpert(hostId, { relations })
            : await this.xpertService.findOneByIdWithinTenant(hostId, {
                  relations
              })
        if (xpert.type !== XpertTypeEnum.Agent) {
            return null
        }

        return resolveRuntimeXpert(xpert as IXpert, options?.isDraft === true)
    }

    private async describeRuntimeAssistant(runtimeXpert: IXpert, options?: ViewHostResolutionOptions) {
        const runtimeScope = await this.resolveRuntimeScope(runtimeXpert, options)

        let canAuthor = false
        if (
            runtimeXpert.tenantId === RequestContext.currentTenantId() &&
            RequestContext.currentUser()?.type === UserType.USER &&
            RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, false)
        ) {
            try {
                await this.xpertService.assertCanAuthorById(runtimeXpert.id, runtimeXpert.workspaceId)
                canAuthor = true
            } catch (error) {
                if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error
            }
        }
        const permissions = assistantViewPermissions(canAuthor)
        const agentContext = await this.resolveAgentContext(runtimeXpert)
        return {
            permissions: async (context: XpertResolvedViewHostContext): Promise<ViewHostPermissions> => {
                const project = await projectHostPermissions(context, this.authorization, this.pluginViews)
                const { tenantId, organizationId, hostId, hostType } = context
                const scope = { tenantId, organizationId, hostId, hostType }
                return {
                    ...(project ?? { levels: [] }),
                    resolveViewGrants: (pluginName, providerKey) =>
                        agentViewGrants(this.queries, scope, pluginName, providerKey)
                }
            },
            workspaceId: runtimeXpert.workspaceId ?? null,
            hostSnapshot: {
                id: runtimeXpert.id,
                name: runtimeXpert.name,
                title: runtimeXpert.title ?? null,
                type: runtimeXpert.type,
                active: runtimeXpert.active ?? true,
                environmentId: runtimeXpert.environmentId ?? null,
                workspaceId: runtimeXpert.workspaceId ?? null,
                organization: runtimeXpert.organization
                    ? { id: runtimeXpert.organizationId, name: runtimeXpert.organization.name }
                    : null,
                workspace: runtimeXpert.workspace
                    ? { id: runtimeXpert.workspaceId, name: runtimeXpert.workspace.name }
                    : null,
                agent: {
                    key: agentContext.agentKey ?? null
                }
            },
            context: {
                application: await this.applicationRuntime.resolveInstallation({
                    tenantId: runtimeXpert.tenantId,
                    organizationId: runtimeXpert.organizationId,
                    userId: RequestContext.currentUserId(),
                    workspaceId: runtimeXpert.workspaceId,
                    xpertId: runtimeXpert.id
                }),
                assistant: {
                    ...(await this.profileIdentity.resolve(runtimeXpert)),
                    organizationId: runtimeXpert.organizationId ?? null,
                    principalUserId: runtimeXpert.userId
                },
                permissions,
                capabilities: agentContext.capabilities,
                hostState: agentContext.hostState,
                runtimeScope
            }
        }
    }

    async canRead(context: XpertViewHostContext, resolution: ViewHostResolution, options?: ViewHostResolutionOptions) {
        if (options?.isDraft) {
            if (!currentViewActorAccess().allowDrafts) return false
            if (!RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, false)) {
                return false
            }

            try {
                await this.xpertService.assertCanAuthorById(context.hostId, resolution.workspaceId)
                return true
            } catch (error) {
                if (error instanceof ForbiddenException || error instanceof NotFoundException) {
                    return false
                }
                throw error
            }
        }

        // Global edit permission does not grant access to another user's installed Assistant.
        // Published Views use the same grants as execution; Studio drafts were checked above.
        try {
            await this.publishedXpertAccessService.getAccessiblePublishedXpert(context.hostId)
            return true
        } catch {
            return false
        }
    }

    async prepareFileAction(
        context: XpertResolvedViewHostContext,
        request: XpertViewActionRequest,
        file: ViewExtensionFileActionFile
    ): Promise<XpertViewActionRequest> {
        await assertAppPlatformUpload(this.commandBus, file.buffer.byteLength)
        const input = isRecord(request.input) ? request.input : {}
        const workspaceUploadPath = getNonEmptyString(input.workspaceUploadPath)
        if (!workspaceUploadPath) {
            return request
        }

        const uploadFileName =
            normalizeWorkspaceUploadFileName(
                getNonEmptyString(input.originalFileName) ??
                    getNonEmptyString(input.fileName) ??
                    getNonEmptyString(input.name) ??
                    file.originalname
            ) ?? 'upload'
        const files = await this.createWorkspaceVolumeClient(context)
        const uploaded = await files.uploadFile(
            '',
            workspaceUploadPath,
            normalizeWorkspaceUploadFile(file, uploadFileName)
        )
        const uploadedFileName = normalizeWorkspaceUploadedFileName(uploaded.filePath, uploadFileName)

        return {
            ...request,
            input: {
                ...input,
                workspaceFile: {
                    ...uploaded,
                    workspacePath: uploaded.filePath,
                    filePath: uploaded.filePath,
                    fileUrl: uploaded.fileUrl ?? uploaded.url,
                    url: uploaded.fileUrl ?? uploaded.url,
                    originalName: uploadedFileName,
                    name: uploadedFileName,
                    mimeType: uploaded.mimeType ?? file.mimetype,
                    size: uploaded.size ?? file.size
                }
            }
        }
    }

    private async createWorkspaceVolumeClient(context: XpertResolvedViewHostContext) {
        const projectId = context.runtimeScope?.projectId
        if (projectId) await this.projectAccessService.assertCanEdit(projectId)
        const scope = projectId
            ? { tenantId: context.tenantId, catalog: 'projects' as const, projectId }
            : (await this.commandBus.execute(new ResolveAssistantFileAccessCommand(context.hostId, 'write', 'runtime')))
                  .scope
        return new VolumeSubtreeClient(this.volumeClient.resolve(scope), {
            allowRootWorkspace: true
        })
    }

    private async resolveRuntimeScope(
        xpert: IXpert,
        options?: ViewHostResolutionOptions
    ): Promise<XpertViewRuntimeScope> {
        const requestedProjectId = options?.runtimeScope?.projectId ?? null
        const conversationId = options?.runtimeScope?.conversationId ?? null
        const actorAccess = currentViewActorAccess()
        if (!actorAccess.allowProjects && requestedProjectId) throw new ForbiddenException()
        let projectId = requestedProjectId

        if (conversationId) {
            const conversation = await this.conversationRepository.findOne({
                where: {
                    id: conversationId,
                    tenantId: RequestContext.currentTenantId(),
                    organizationId: RequestContext.getOrganizationId() ?? IsNull(),
                    ...(actorAccess.conversationOwnerId
                        ? { createdById: actorAccess.conversationOwnerId, projectId: IsNull() }
                        : {})
                },
                relations: ['xpert']
            })
            if (!conversation) throw new NotFoundException('The requested conversation was not found')
            if (
                actorAccess.conversationOwnerId &&
                (conversation.createdById !== actorAccess.conversationOwnerId ||
                    conversation.projectId ||
                    conversation.purpose === 'group' ||
                    conversation.purpose === 'group_assistant_runtime')
            )
                throw new ForbiddenException()
            if (requestedProjectId && requestedProjectId !== (conversation.projectId ?? null)) {
                throw new ForbiddenException('The requested Project does not match the conversation Project')
            }
            if (!conversation.xpert || !this.xpertBindingService.isSameXpert(conversation.xpert, xpert)) {
                throw new ForbiddenException('The conversation does not belong to this Xpert')
            }
            projectId = conversation.projectId ?? null
        }

        if (projectId) {
            const access = conversationId
                ? await this.projectAccessService.assertCanReadXpert(projectId, xpert.id)
                : await this.projectAccessService
                      .assertCanUseXpert(projectId, xpert.id)
                      .catch(async (error: unknown) => {
                          if (!(error instanceof ForbiddenException)) throw error
                          const readable = await this.projectAccessService.assertCanReadXpert(projectId, xpert.id)
                          if (readable.project.status !== 'archived') throw error
                          return readable
                      })
            return {
                projectId,
                conversationId,
                dataScopeKey: `project:${projectId}`,
                project: { id: access.project.id, name: access.project.name, status: access.project.status },
                projectAccess: toProjectViewAccess(access.role, access.project.status),
                workspaceFiles: { catalog: 'projects', scopeId: projectId, projectId }
            }
        }

        const fileScope = resolveXpertDataVolumeScope({
            tenantId: xpert.tenantId,
            userId: RequestContext.currentUserId(),
            xpertId: xpert.id,
            workspaceDataScope: xpert.workspaceDataScope
        })
        const scopeId = xpert.id
        const dataScopeKey =
            fileScope.catalog === 'user-xperts'
                ? `${fileScope.catalog}:${fileScope.userId}:${scopeId}`
                : `${fileScope.catalog}:${scopeId}`
        return {
            projectId: null,
            conversationId,
            dataScopeKey,
            project: null,
            projectAccess: null,
            workspaceFiles: {
                catalog: fileScope.catalog,
                scopeId,
                xpertId: xpert.id,
                userId: fileScope.userId ?? null,
                isolateByUser: fileScope.catalog === 'xperts' ? fileScope.isolateByUser : true
            }
        }
    }

    private async resolveAgentContext(xpert: IXpert): Promise<{
        agentKey: string | null
        capabilities: XpertViewHostCapabilities
        hostState: XpertViewHostState
    }> {
        const { agentKey, features, availableAgents, middlewareProviders, middlewareNodeKeys } = agentCapabilities(
            xpert,
            this.agentMiddlewareRegistry
        )
        const knowledgebaseIds = xpert.agent?.knowledgebaseIds ?? []
        const externalAssistants = agentKey ? await this.resolveExternalAssistants(xpert, agentKey) : []

        return {
            agentKey,
            capabilities: {
                features: agentViewFeatures(xpert, features)
            },
            hostState: {
                agent: {
                    key: agentKey,
                    availableAgents,
                    ...(externalAssistants.length ? { externalAssistants } : {}),
                    middlewareProviders,
                    middlewareNodeKeys,
                    connections: knowledgebaseIds.map((id) => ({
                        type: 'knowledgebase',
                        id
                    }))
                }
            }
        }
    }

    /** Resolve required direct bindings and strip internal identifiers before projecting host state. */
    private async resolveExternalAssistants(xpert: IXpert, agentKey: string) {
        const targetIds = directExternalAssistantIds(xpert, agentKey)
        const candidates = await Promise.all(
            targetIds.map(async (id) => {
                try {
                    return currentViewActorAccess().publishedOnly
                        ? await this.publishedXpertAccessService.getAccessiblePublishedXpert(id, {
                              relations: ['agent']
                          })
                        : await this.xpertService.findOneByIdWithinTenant(id, { relations: ['agent'] })
                } catch {
                    return null
                }
            })
        )
        return candidates
            .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null)
            .map((candidate) => safeExternalAssistantBinding(describeExternalAssistantBinding(xpert, candidate)))
    }
}

function normalizeWorkspaceUploadFile(file: ViewExtensionFileActionFile, fileName: string) {
    return {
        originalname: fileName,
        buffer: file.buffer,
        mimetype: file.mimetype
    }
}

function normalizeWorkspaceUploadedFileName(filePath?: string, fallback?: string) {
    const fileName = getFileNameFromPath(filePath)
    if (fileName) {
        return normalizeWorkspaceUploadFileName(fileName) ?? fileName
    }
    return normalizeWorkspaceUploadFileName(fallback) ?? 'upload'
}

function normalizeWorkspaceUploadFileName(fileName?: string) {
    try {
        return normalizeUploadedFileName(fileName)
    } catch {
        return getNonEmptyString(fileName)
    }
}

function getFileNameFromPath(filePath?: string) {
    const value = getNonEmptyString(filePath)
    if (!value) {
        return undefined
    }
    const clean = value.split('?')[0].split('#')[0]
    const segments = clean.split('/').filter(Boolean)
    return getNonEmptyString(segments[segments.length - 1])
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function getNonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
