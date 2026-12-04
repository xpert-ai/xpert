import { ReadConversationAttemptTargetQuery } from '../queries/index'
import { treeParameters } from '../../chat-conversation/project-tree/schema'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { ReadProjectConversationsQuery, ReadConversationTreeQuery } from '../../chat-conversation/queries/index'
import { creatorSummary } from '../../shared/creator-summary'
import {
    AGENT_WORKBENCH_SLOT,
    AIPermissionsEnum,
    SecretTokenBindingType,
    WORKBENCH_NAVIGATION_OPEN_COMMAND,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewQuery
} from '@xpert-ai/contracts'
import { RequestContext, ViewExtensionProvider, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { z } from 'zod'
import { XpertProjectFeatureGuard } from '../guards/project-feature.guard'
import { XpertProjectService } from '../project.service'
import { projectRemoteEntry } from './project-remote-entry'

const provider = 'platform.project-list'
const parameters = z
    .object({
        treeState: z.string().max(24000).optional(),
        manageableOnly: z.boolean().optional(),
        applicationKey: z.string().min(1).optional(),
        projectTypeKey: z.string().min(1).optional(),
        unclassified: z.boolean().optional(),
        expandedProjectIds: z
            .string()
            .max(924)
            .transform((value) => (value ? value.split(',') : []))
            .pipe(z.array(z.string().uuid()).max(25))
            .optional(),
        directoryPage: z.number().int().positive().max(100000).optional(),
        directorySearch: z.string().max(200).optional()
    })
    .strict()
const conversationParameters = z
    .object({ operation: z.literal('conversations'), projectId: z.string().uuid() })
    .strict()
const paging = z.object({
    page: z.number().int().positive().max(100000).default(1),
    pageSize: z.number().int().positive().max(100).default(25)
})

@ViewExtensionProvider(provider)
export class ProjectListViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly projects: XpertProjectService,
        private readonly feature: XpertProjectFeatureGuard,
        private readonly queries: QueryBus
    ) {}

    supports(context: XpertResolvedViewHostContext) {
        const actor = RequestContext.currentApiPrincipal()
        return (
            context.hostType === 'agent' &&
            !!context.userId &&
            context.userId === RequestContext.currentUserId() &&
            context.tenantId === RequestContext.currentTenantId() &&
            (context.organizationId ?? null) === (RequestContext.getOrganizationId() ?? null) &&
            (actor?.principalType !== 'client_secret' ||
                actor.clientSecretBindingType === SecretTokenBindingType.USER_XPERT) &&
            RequestContext.hasPermissions([AIPermissionsEnum.XPERT_PROJECT_VIEW])
        )
    }

    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (slot !== AGENT_WORKBENCH_SLOT || !this.supports(context)) return []
        return [
            {
                key: 'list',
                title: { en_US: 'Project list', zh_Hans: '项目列表' },
                hostType: 'agent',
                slot,
                icon: {
                    type: 'svg',
                    value: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 7V5h6l2 2h10v12H3z"/><path d="M3 10h18"/></svg>'
                },
                activation: { requiredFeatures: ['project.tasks'] },
                workbench: { openMode: 'on-demand', menu: { enabled: true, order: 49 } },
                source: { provider },
                refreshable: true,
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'project-list' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: {
                        supportsPagination: true,
                        supportsCursor: true,
                        supportsSearch: true,
                        supportsParameters: true,
                        defaultPageSize: 25
                    }
                },
                clientCommands: [
                    {
                        key: WORKBENCH_NAVIGATION_OPEN_COMMAND,
                        label: { en_US: 'Open project or conversation', zh_Hans: '打开项目或会话' }
                    }
                ]
            }
        ]
    }

    async getViewData(context: XpertResolvedViewHostContext, _viewKey: string, query: XpertViewQuery) {
        if (!this.supports(context)) throw new ForbiddenException(t('server-ai:Error.ProjectPermissionRequired'))
        await this.feature.canActivate()
        if (_viewKey !== 'list') throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
        const pagination = paging.safeParse(query)
        if (!pagination.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
        const take = pagination.data.pageSize
        const skip = (pagination.data.page - 1) * take
        if (query.parameters?.operation === 'attempt-target') {
            const input = z
                .object({
                    operation: z.literal('attempt-target'),
                    projectId: z.string().uuid(),
                    conversationId: z.string().uuid(),
                    attemptId: z.string().uuid()
                })
                .strict()
                .safeParse(query.parameters)
            if (!input.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
            return {
                item: await this.queries.execute(
                    new ReadConversationAttemptTargetQuery(
                        input.data.projectId,
                        input.data.conversationId,
                        context.hostId,
                        input.data.attemptId
                    )
                )
            }
        }
        if (query.parameters?.operation === 'conversation-tree') {
            const parsed = treeParameters.safeParse(query.parameters)
            if (!parsed.success || take > 50 || !z.string().max(256).optional().safeParse(query.cursor).success)
                throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
            return this.queries.execute(new ReadConversationTreeQuery(context.hostId, parsed.data, query.cursor, take))
        }
        if (query.parameters?.operation === 'conversations') {
            const children = conversationParameters.safeParse(query.parameters)
            if (!children.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
            const result = await this.queries.execute(
                new ReadProjectConversationsQuery(children.data.projectId, context.hostId, skip, take)
            )
            return { ...result, page: pagination.data.page, pageSize: take }
        }
        const parsed = parameters.safeParse(query.parameters ?? {})
        if (!parsed.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
        const { manageableOnly, expandedProjectIds, directoryPage, directorySearch, treeState, ...filter } = parsed.data
        const { items, types, total, assistantName } = await this.projects.listAssistantProjects({
            xpertId: context.hostId,
            status: 'all',
            manageableOnly,
            skip,
            take,
            filter: { ...filter, search: query.search }
        })
        return {
            items: items.map(
                ({
                    id,
                    name,
                    description,
                    applicationKey,
                    projectTypeKey,
                    projectTypeSnapshot,
                    updatedAt,
                    status,
                    myRole,
                    canEdit,
                    canManage,
                    createdBy
                }) => ({
                    id,
                    name,
                    description,
                    applicationKey,
                    projectTypeKey,
                    typeTitle: projectTypeSnapshot?.title,
                    updatedAt,
                    archived: status === 'archived',
                    myRole,
                    canEdit,
                    canManage,
                    creator: creatorSummary(createdBy)
                })
            ),
            total,
            summary: {
                assistantName,
                types: types.map(({ applicationKey, projectTypeKey, snapshot }) => ({
                    applicationKey,
                    projectTypeKey,
                    title: snapshot?.title
                }))
            }
        }
    }

    getRemoteComponentEntry() {
        return projectRemoteEntry('project-list', 'Project list')
    }
}
