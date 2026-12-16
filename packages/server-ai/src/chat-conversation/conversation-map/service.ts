import { readCheckpoints } from './checkpoint-reader'
import type { CheckpointQuery } from './checkpoint.schema'
import { ChatConversationThread } from '../conversation-thread.entity'
import { Optional } from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { XpertService } from '../../xpert/xpert.service'
import { ExecutionTraceStore } from '../../xpert-agent-execution/trace/trace.store'
import type { TracePage, TraceTarget, TraceQuery, Capture } from '../../xpert-agent-execution/trace/trace.schema'
import { BadRequestException, ForbiddenException, HttpException, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { DataSource, In, IsNull } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import type { IChatMessage, XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { ChatConversationService } from '../conversation.service'
import { ChatConversationThreadService } from '../conversation-thread.service'
import { ConversationBranchCommand } from '../conversation-branch/branch.command'
import { ChatConversationUpsertCommand } from '../commands/upsert.command'
import { ChatConversation } from '../conversation.entity'
import { XpertProjectService } from '../../xpert-project/project.service'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { WorkbenchAssistantConversationNavigationService } from '../workbench-assistant-conversation-navigation.service'
import { humanMessageSummary, latestUpdate, matches, turnNodes } from './presentation'
import type {
    MapAction,
    MapSourceNode as MapNode,
    MapSourcePage as MapPage,
    MapQuery,
    MapOptionsQuery,
    MapOptionsPage
} from './schema'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { readSegments } from './segment-reader'
import { conversationTrail } from './trail-conversation'
import { executionTrail } from './trail-execution'
import { readTrailRuns } from './trail-reader'
import type { TrailGraph, TrailQuery } from './trail.schema'
import { isRuntimeChatMessage } from '@xpert-ai/contracts'
import { ReadTrailActivityCommand } from '../../agent-invocation/execution-view/read-trail-activity.command'
import { appendTrailActivity } from './trail-activity'
import { messageAncestorPath } from '../message-path'

// New conversations can have messages before a title has been generated.
function displayConversationTitle(title: string | null | undefined): string {
    return title?.trim() ? title : t('server-ai:ConversationMap.Untitled')
}

@Injectable()
export class ConversationMapService {
    constructor(
        private readonly conversations: ChatConversationService,
        private readonly threads: ChatConversationThreadService,
        private readonly projects: XpertProjectService,
        private readonly access: XpertProjectAccessService,
        private readonly published: PublishedXpertAccessService,
        private readonly navigation: WorkbenchAssistantConversationNavigationService,
        private readonly commands: CommandBus,
        private readonly db: DataSource,
        @Optional() private readonly traces?: ExecutionTraceStore,
        @Optional() private readonly authors?: XpertService
    ) {}

    private async scope(context: XpertResolvedViewHostContext) {
        if (
            context.hostType !== 'agent' ||
            context.userId !== RequestContext.currentUserId() ||
            context.tenantId !== RequestContext.currentTenantId() ||
            (context.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null)
        )
            throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
        const ids = await this.published.getAccessiblePublishedXpertFamilyIds(context.hostId)
        return ids
    }
    private async conversation(
        context: XpertResolvedViewHostContext,
        id: string,
        operation: 'read' | 'contribute' | 'manage' = 'read'
    ) {
        const ids = await this.scope(context)
        const conversation = await this.conversations.assertAccess(id, operation)
        if (!conversation.xpertId || !ids.includes(conversation.xpertId))
            throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
        if (conversation.projectId) await this.access.assertCanReadXpert(conversation.projectId, context.hostId)
        return conversation
    }
    async projectOptions(context: XpertResolvedViewHostContext, offset = 0) {
        await this.scope(context)
        const page = await this.projects.findAvailableForXpert({ xpertId: context.hostId, skip: offset, take: 50 })
        return {
            projects: page.items.map(({ id, name }) => ({ id, name })),
            nextOffset: offset + page.items.length < page.total ? offset + page.items.length : null
        }
    }

    async options(context: XpertResolvedViewHostContext, query: MapOptionsQuery): Promise<MapOptionsPage> {
        const family = await this.scope(context)
        if (query.kind === 'projects') {
            const page = await this.projects.findAvailableForXpert({
                xpertId: context.hostId,
                filter: { search: query.search },
                skip: query.offset,
                take: query.limit
            })
            return {
                options: page.items.map(({ id, name }) => ({ value: id, label: name })),
                nextOffset: query.offset + page.items.length < page.total ? query.offset + page.items.length : null
            }
        }
        const projectId = query.projectId === undefined ? (context.runtimeScope?.projectId ?? null) : query.projectId
        if (projectId) await this.access.assertCanReadXpert(projectId, context.hostId)
        const [items, total] = await this.conversations.findReadableFamilyConversations(
            family,
            projectId,
            query.offset,
            query.limit,
            undefined,
            query.search
        )
        return {
            options: items.map(({ id, title }) => ({ value: id, label: displayConversationTitle(title) })),
            nextOffset: query.offset + items.length < total ? query.offset + items.length : null
        }
    }

    private async threadSummary(threadId: string, conversationId: string) {
        const thread = await this.threads.requireByThreadId(threadId)
        if (thread.conversationId !== conversationId)
            throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
        const messages = await this.threads.findVisibleMessages(threadId, {
            where: { role: 'human' },
            order: { createdAt: 'DESC' },
            take: 1
        })
        return {
            updatedAt: latestUpdate(
                thread.updatedAt,
                thread.createdAt,
                messages.items[0]?.updatedAt,
                messages.items[0]?.createdAt
            ),
            lastHumanMessage: humanMessageSummary(messages.items[0], threadId)
        }
    }
    private async trailScope(
        context: XpertResolvedViewHostContext,
        query: { conversationId?: string; threadId?: string; projectId?: string | null }
    ) {
        if (!query.conversationId) throw new BadRequestException()
        const conversation = await this.conversation(context, query.conversationId)
        await this.threads.ensurePrimary(conversation)
        const threadId = query.threadId ?? conversation.threadId
        const selected = await this.threads.requireByThreadId(threadId)
        if (selected.conversationId !== conversation.id)
            throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
        if (query.projectId !== undefined && query.projectId !== (conversation.projectId ?? null))
            throw new ForbiddenException()
        return { conversation, threadId, selected }
    }
    private async reply(threadId: string, messageId: string): Promise<IChatMessage> {
        const messages = await this.threads.findVisibleMessages(threadId)
        const message = messages.items.find((item) => item.id === messageId)
        if (!message || message.role !== 'ai' || isRuntimeChatMessage(message))
            throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
        return { ...message, historical: message.historicalAgentRuns != null }
    }
    private async traceAccess(context: XpertResolvedViewHostContext) {
        // ChatKit represents interactive editors with a user session bound to this Assistant.
        // API keys and grants delegated by projects or shared conversations cannot inspect traces.
        const principal = RequestContext.currentApiPrincipal()
        if (
            principal &&
            !(
                principal.principalType === 'client_secret' &&
                principal.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
                principal.resourceScope?.kind === 'assistant' &&
                principal.resourceScope.xpertId === context.hostId &&
                principal.grantSource?.kind === 'assistant' &&
                principal.id === context.userId &&
                principal.tenantId === context.tenantId
            )
        )
            return false
        if (
            !this.authors ||
            !context.workspaceId ||
            !context.organizationId ||
            context.assistant?.organizationId !== context.organizationId ||
            !context.permissions?.includes(AIPermissionsEnum.XPERT_EDIT) ||
            RequestContext.currentUser()?.type !== UserType.USER ||
            !RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, false)
        )
            return false
        try {
            await this.authors.assertCanAuthorById(context.hostId)
            const row = await this.authors.findOneByIdWithinTenant(context.hostId)
            return (
                row.active !== false &&
                row.workspaceId === context.workspaceId &&
                row.tenantId === context.tenantId &&
                row.organizationId === context.organizationId
            )
        } catch {
            return false
        }
    }
    private traceScope(context: XpertResolvedViewHostContext, conversationId: string, threadId: string) {
        return {
            tenantId: context.tenantId,
            organizationId: context.organizationId,
            userId: context.userId,
            conversationId,
            threadId
        }
    }
    async runningThreads(context: XpertResolvedViewHostContext, conversationIds: string[], projectId: string | null) {
        await this.scope(context)
        const active = await this.db.getRepository(ChatConversationThread).find({
            where: {
                tenantId: context.tenantId,
                organizationId: context.organizationId ?? IsNull(),
                conversationId: In(conversationIds),
                status: In(['busy', 'pausing'])
            },
            select: { conversationId: true, threadId: true },
            take: 50
        })
        const allowed = new Set<string>()
        for (const id of new Set(active.map((t) => t.conversationId))) {
            try {
                const row = await this.conversation(context, id)
                if ((row.projectId ?? null) === projectId) allowed.add(id)
            } catch (error) {
                if (!(error instanceof HttpException) || ![403, 404].includes(error.getStatus())) throw error
            }
        }
        return active
            .filter((t) => allowed.has(t.conversationId))
            .map(({ conversationId, threadId }) => ({ conversationId, threadId }))
    }
    async trailTarget(context: XpertResolvedViewHostContext, query: TraceTarget) {
        const { conversation, threadId, selected } = await this.trailScope(context, query)
        const access = (await this.traceAccess(context)) && !!this.traces?.ready
        const armed =
            access && (await this.traces.armed(this.traceScope(context, conversation.id, threadId)).catch(() => false))
        const active = selected.runControl?.executionId
        const messages = await this.threads.findVisibleMessages(threadId)
        const candidates = messages.items.filter(
            (item) =>
                item.role === 'ai' &&
                !isRuntimeChatMessage(item) &&
                !!item.executionId &&
                (active ? item.executionId === active : item.id === selected.headMessageId)
        )
        const messageId = candidates.length === 1 ? candidates[0].id : undefined
        return { threadId, messageId, waiting: !messageId, access, armed }
    }
    async armTrace(context: XpertResolvedViewHostContext, query: Capture) {
        const { conversation, threadId } = await this.trailScope(context, query)
        if (!this.traces?.ready || !(await this.traceAccess(context))) throw new ForbiddenException()
        await this.traces.arm(this.traceScope(context, conversation.id, threadId), query.enabled)
        return { armed: query.enabled }
    }
    async checkpoints(context: XpertResolvedViewHostContext, query: CheckpointQuery) {
        const { conversation, threadId, selected } = await this.trailScope(context, query)
        if (conversation.createdById !== context.userId || !(await this.traceAccess(context)))
            throw new ForbiddenException()
        const message = await this.reply(threadId, query.messageId)
        if (message.historical || !message.executionId || message.createdInThreadId !== threadId)
            throw new ForbiddenException()
        const { runs } = await readTrailRuns(this.db, context, message, threadId)
        const run = runs.find((item) => item.id === query.executionId)
        if (!run || !runs.some((item) => item.isRoot && item.id === message.executionId)) throw new ForbiddenException()
        return readCheckpoints(
            this.db,
            context,
            query,
            !!run.isRoot,
            selected.runControl?.executionId === message.executionId
        )
    }
    async trace(context: XpertResolvedViewHostContext, query: TraceQuery): Promise<TracePage> {
        const { conversation, threadId } = await this.trailScope(context, query)
        const message = await this.reply(threadId, query.messageId)
        const page: TracePage = { access: false, armed: false, gap: false, cursor: 0, more: false, events: [] }
        const detail = query.operation === 'traceDetail' || query.operation === 'traceStateDiff'
        if (
            message.historical ||
            !message.executionId ||
            (message.createdInThreadId && message.createdInThreadId !== threadId)
        ) {
            if (detail) throw new ForbiddenException()
            return page
        }
        const { runs } = await readTrailRuns(this.db, context, message, threadId)
        if (!runs.some((run) => run.id === message.executionId && run.isRoot)) throw new ForbiddenException()
        if (!detail && query.operation === 'traceSnapshot')
            page.timings = runs.flatMap((run) =>
                run.createdAt
                    ? [
                          {
                              id: run.id,
                              start: Date.parse(run.createdAt),
                              end: run.completedAt ? Date.parse(run.completedAt) : undefined
                          }
                      ]
                    : []
            )
        if (!(await this.traceAccess(context))) {
            if (detail) throw new ForbiddenException()
            return page
        }
        const scope = this.traceScope(context, conversation.id, message.createdInThreadId ?? threadId)
        if (!this.traces?.ready) return { ...page, unavailable: true }
        if (detail && !query.indices?.length) throw new BadRequestException()
        const data = await Promise.all([
            this.traces.read(scope, message.executionId, query.cursor, detail ? query.indices : undefined),
            this.traces.armed(scope)
        ]).catch(() => null)
        if (!data) return { ...page, unavailable: true }
        const [result, armed] = data
        const allowed = new Set(runs.map((run) => run.id))
        const events: TracePage['events'] = result.events.map((event) => {
            if (allowed.has(event.executionId)) return event
            // Keep committed offsets aligned without disclosing an unbound child.
            return { id: 'gap', at: 0, executionId: '', segment: '', kind: 'node', phase: 'cancelled', name: '' }
        })
        return {
            ...page,
            ...result,
            events,
            access: true,
            armed,
            gap: result.gap || events.some((e) => !e.executionId)
        }
    }
    async trail(context: XpertResolvedViewHostContext, query: TrailQuery): Promise<TrailGraph> {
        const { conversation, threadId } = await this.trailScope(context, query)
        const title = displayConversationTitle(conversation.title)
        if (query.messageId) {
            const recorded = await this.reply(threadId, query.messageId)
            const { runs, truncated } = await readTrailRuns(this.db, context, recorded, threadId)
            const graph = executionTrail(conversation.id, threadId, title, recorded, runs)
            if (truncated) graph.coverage.push('record_limit')
            if (!recorded.historical && runs.length) {
                const activities = await this.commands.execute(
                    new ReadTrailActivityCommand(
                        {
                            ...context,
                            runtimeScope: context.runtimeScope
                                ? {
                                      ...context.runtimeScope,
                                      conversationId: conversation.id,
                                      projectId: conversation.projectId ?? null
                                  }
                                : undefined
                        },
                        runs.map((run) => run.id)
                    )
                )
                appendTrailActivity(graph, activities.items, runs)
                if (activities.limitReached) graph.coverage.push('record_limit')
            }
            graph.coverage = [...new Set(graph.coverage)]
            return graph
        }
        const all = await this.threads.listByConversation(conversation.id)
        const editedParents = new Set(
            all.filter((thread) => thread.metadata.purpose === 'message-edit').map((thread) => thread.parentThreadId)
        )
        const visible = all.filter(
            (thread) =>
                query.showHistory ||
                thread.threadId === threadId ||
                (thread.metadata.purpose !== 'message-edit' && !editedParents.has(thread.threadId))
        )
        const repository = this.db.getRepository(ChatMessage)
        const scope = {
            conversationId: conversation.id,
            tenantId: context.tenantId,
            organizationId: context.organizationId ?? IsNull()
        }
        const links = await repository.find({
            where: scope,
            select: {
                id: true,
                parentId: true,
                role: true,
                status: true,
                executionId: true,
                messageEnvelope: true,
                createdInThreadId: true,
                createdAt: true,
                updatedAt: true
            }
        })
        const visibleIds = [
            ...new Set(
                visible.flatMap((thread) =>
                    thread.headMessageId
                        ? messageAncestorPath(links, thread.headMessageId)
                              .filter(
                                  (message) => !isRuntimeChatMessage(message) && ['human', 'ai'].includes(message.role)
                              )
                              .map((message) => message.id)
                        : []
                )
            )
        ]
        const summaries = visibleIds.length
            ? await repository.find({
                  where: { ...scope, id: In(visibleIds.slice(0, 5000)) },
                  select: { id: true, content: true }
              })
            : []
        const content = new Map(summaries.map((message) => [message.id, message.content]))
        const messages = links.map((message) => ({ ...message, content: content.get(message.id) }))
        const graph = conversationTrail(
            conversation.id,
            title,
            threadId,
            visible.map((thread) => ({
                threadId: thread.threadId,
                headMessageId: thread.headMessageId,
                title:
                    thread.metadata.title ||
                    t(
                        `server-ai:ConversationMap.${thread.threadId === threadId ? 'Current' : thread.metadata.purpose === 'message-edit' ? 'History' : 'SideChat'}`
                    ),
                current: thread.threadId === threadId,
                status: thread.status,
                purpose: thread.metadata.purpose
            })),
            messages
        )
        if (visibleIds.length > 5000) graph.coverage.push('record_limit')
        if (conversation.branchSource) {
            // A provenance pointer alone is not access to the source conversation.
            try {
                await this.conversation(context, conversation.branchSource.conversationId)
                graph.source = {
                    conversationId: conversation.branchSource.conversationId,
                    threadId: conversation.branchSource.threadId,
                    messageId: conversation.branchSource.messageId
                }
            } catch (error) {
                if (!(error instanceof HttpException) || ![403, 404].includes(error.getStatus())) throw error
            }
        }
        graph.coverage = [...new Set(graph.coverage)]
        return graph
    }
    async read(context: XpertResolvedViewHostContext, query: MapQuery): Promise<MapPage> {
        const family = await this.scope(context)
        const projectId = query.projectId === undefined ? (context.runtimeScope?.projectId ?? null) : query.projectId
        let projectTitle = t('server-ai:ConversationMap.Unassigned')
        let projectUpdatedAt: string | undefined
        if (projectId) {
            await this.access.assertCanReadXpert(projectId, context.hostId)
            const { project } = await this.access.assertCanRead(projectId)
            projectTitle = project.name
            projectUpdatedAt = latestUpdate(project.updatedAt, project.createdAt)
        }
        const page: MapPage = {
            currentConversationId: context.runtimeScope?.conversationId ?? null,
            nodes: [],
            nextOffset: null,
            total: 0,
            projectId,
            projectTitle,
            projectUpdatedAt,
            assistantId: context.hostId
        }
        if (query.conversationId) {
            const conversation = await this.conversation(context, query.conversationId)
            const conversationTitle = displayConversationTitle(conversation.title)
            if ((conversation.projectId ?? null) !== projectId)
                throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
            if (query.representation === 'segments' && !query.search && !query.threadId) {
                await this.threads.ensurePrimary(conversation)
                const all = await this.threads.listByConversation(conversation.id)
                const editedParents = new Set(
                    all
                        .filter((thread) => thread.metadata.purpose === 'message-edit')
                        .map((thread) => thread.parentThreadId)
                )
                const visible = all.filter(
                    (thread) =>
                        query.showHistory ||
                        thread.threadId === conversation.threadId ||
                        (thread.metadata.purpose !== 'message-edit' && !editedParents.has(thread.threadId))
                )
                const boundaries = new Set<string>()
                for (let offset = 0; ; offset += 50) {
                    const [sources, total] = await this.conversations.findReadableFamilyConversations(
                        family,
                        projectId,
                        offset,
                        50,
                        conversation.id
                    )
                    for (const source of sources)
                        if (source.branchSource?.messageId) boundaries.add(source.branchSource.messageId)
                    if (!sources.length || offset + sources.length >= total) break
                }
                page.nodes = await readSegments(
                    this.db.getRepository(ChatMessage),
                    {
                        conversationId: conversation.id,
                        tenantId: context.tenantId,
                        organizationId: context.organizationId
                    },
                    conversationTitle,
                    visible.map((thread) => ({
                        threadId: thread.threadId,
                        headMessageId: thread.headMessageId,
                        title:
                            thread.metadata.title ||
                            (thread.threadId === conversation.threadId
                                ? t('server-ai:ConversationMap.Current')
                                : thread.metadata.purpose === 'message-edit'
                                  ? t('server-ai:ConversationMap.History')
                                  : t('server-ai:ConversationMap.SideChat')),
                        current: thread.threadId === conversation.threadId,
                        status: thread.status ?? 'idle'
                    })),
                    boundaries
                )
                page.total = page.nodes.length
                // Topology is atomic. Splitting it into pages would manufacture segment boundaries.
                return page
            } else if (query.threadId) {
                const thread = await this.threads.requireByThreadId(query.threadId)
                if (thread.conversationId !== conversation.id)
                    throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
                const messages = await this.threads.findVisibleMessages(thread.threadId)
                const turns = turnNodes(
                    messages.items,
                    thread.threadId,
                    conversation.id,
                    query.showShared,
                    '',
                    conversationTitle
                )
                page.nodes = turns.slice(query.offset, query.offset + query.limit)
                page.total = turns.length
            } else {
                await this.threads.ensurePrimary(conversation)
                const all = await this.threads.listByConversation(conversation.id)
                const editedParents = new Set(
                    all
                        .filter((thread) => thread.metadata.purpose === 'message-edit')
                        .map((thread) => thread.parentThreadId)
                )
                const visible = all.filter(
                    (thread) =>
                        query.showHistory ||
                        thread.threadId === conversation.threadId ||
                        (thread.metadata.purpose !== 'message-edit' && !editedParents.has(thread.threadId))
                )
                page.nodes = await Promise.all(
                    visible.slice(query.offset, query.offset + query.limit).map(
                        async (thread): Promise<MapNode> => ({
                            ...(await this.threadSummary(thread.threadId, conversation.id)),
                            id: `thread:${thread.threadId}`,
                            kind: 'thread',
                            parentId: `conversation:${conversation.id}`,
                            conversationId: conversation.id,
                            conversationTitle,
                            threadId: thread.threadId,
                            parentThreadId: thread.parentThreadId,
                            sourceMessageId: thread.forkedFromMessageId ?? undefined,
                            title:
                                thread.metadata.title ||
                                (thread.threadId === conversation.threadId
                                    ? t('server-ai:ConversationMap.Current')
                                    : thread.metadata.purpose === 'message-edit'
                                      ? t('server-ai:ConversationMap.History')
                                      : t('server-ai:ConversationMap.SideChat')),
                            preview: '',
                            purpose: thread.metadata.purpose,
                            current: thread.threadId === conversation.threadId,
                            status: thread.status,
                            expandable: Boolean(thread.headMessageId)
                        })
                    )
                )
                page.total = visible.length
            }
        } else {
            const [conversations, total] = await this.conversations.findReadableFamilyConversations(
                family,
                projectId,
                query.offset,
                query.limit
            )
            page.total = total
            let scanned = 0
            for (const conversation of conversations) {
                const summary: Pick<MapNode, 'updatedAt' | 'lastHumanMessage'> =
                    query.representation === 'segments' && !query.search
                        ? {}
                        : await this.threadSummary(conversation.threadId, conversation.id)
                const node: MapNode = {
                    ...summary,
                    id: `conversation:${conversation.id}`,
                    kind: 'conversation',
                    parentId: `project:${projectId ?? 'unassigned'}`,
                    conversationId: conversation.id,
                    threadId: conversation.threadId,
                    title: displayConversationTitle(conversation.title),
                    updatedAt: latestUpdate(
                        conversation.updatedAt,
                        conversation.createdAt,
                        summary.updatedAt ? new Date(summary.updatedAt) : undefined
                    ),
                    preview: '',
                    expandable: true,
                    path: [{ id: `project:${projectId ?? 'unassigned'}`, title: projectTitle }],
                    sourceConversationId: conversation.branchSource?.conversationId,
                    sourceMessageId: conversation.branchSource?.messageId
                }
                if (!query.search) {
                    page.nodes.push(node)
                    continue
                }
                await this.threads.ensurePrimary(conversation)
                const all = await this.threads.listByConversation(conversation.id)
                const editedParents = new Set(
                    all
                        .filter((thread) => thread.metadata.purpose === 'message-edit')
                        .map((thread) => thread.parentThreadId)
                )
                const hits = new Map<string, MapNode>()
                for (const thread of all) {
                    if (
                        !query.showHistory &&
                        (thread.metadata.purpose === 'message-edit' || editedParents.has(thread.threadId)) &&
                        thread.threadId !== conversation.threadId
                    )
                        continue
                    const visible = await this.threads.findVisibleMessages(thread.threadId)
                    for (const turn of turnNodes(
                        visible.items,
                        thread.threadId,
                        conversation.id,
                        true,
                        query.search,
                        node.title
                    )) {
                        if (!matches(turn, query.search)) continue
                        const previous = hits.get(turn.messageId!)
                        if (previous) {
                            previous.threadIds!.push(thread.threadId)
                            previous.branchOptions!.push({
                                threadId: thread.threadId,
                                title:
                                    thread.metadata.title ||
                                    (thread.threadId === conversation.threadId
                                        ? t('server-ai:ConversationMap.Current')
                                        : t('server-ai:ConversationMap.SideChat'))
                            })
                        } else
                            hits.set(turn.messageId!, {
                                ...turn,
                                threadIds: [thread.threadId],
                                branchOptions: [
                                    {
                                        threadId: thread.threadId,
                                        title:
                                            thread.metadata.title ||
                                            (thread.threadId === conversation.threadId
                                                ? t('server-ai:ConversationMap.Current')
                                                : t('server-ai:ConversationMap.SideChat'))
                                    }
                                ],
                                path: [
                                    { id: `project:${projectId ?? 'unassigned'}`, title: projectTitle },
                                    { id: node.id, title: node.title },
                                    {
                                        id: `thread:${thread.threadId}`,
                                        title: thread.metadata.title || t('server-ai:ConversationMap.Branch')
                                    },
                                    { id: turn.id, title: turn.title }
                                ]
                            })
                    }
                }
                const results = [...(matches(node, query.search) ? [node] : []), ...hits.values()]
                const start = scanned === 0 ? query.searchOffset : 0
                const batch = results.slice(start, start + query.limit - page.nodes.length)
                page.nodes.push(...batch)
                if (start + batch.length < results.length) {
                    page.nextOffset = query.offset + scanned
                    page.nextSearchOffset = start + batch.length
                    break
                }
                scanned++
                if (page.nodes.length >= query.limit) {
                    page.nextOffset = query.offset + scanned < total ? query.offset + scanned : null
                    break
                }
            }
            const options = await this.projectOptions(context)
            page.projects = options.projects
            page.projectsNextOffset = options.nextOffset
            // Search scans bounded conversation pages; total is scanned conversation scope, not a fabricated hit count.
            if (!query.search || (page.nextOffset === null && page.nodes.length < query.limit))
                page.nextOffset =
                    query.offset + conversations.length < total ? query.offset + conversations.length : null
            return page
        }
        page.nextOffset = query.offset + query.limit < page.total ? query.offset + query.limit : null
        return page
    }

    async act(context: XpertResolvedViewHostContext, input: MapAction) {
        await this.scope(context)
        if (input.type === 'create') {
            await this.published.getAccessiblePublishedXpert(context.hostId)
            if (input.projectId) await this.projects.assertRuntimeAccess(input.projectId, context.hostId)
            const result = await this.db.transaction(async (manager) => {
                await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
                    `conversation-map:${context.userId}:${input.requestId}`
                ])
                const existing = await this.conversations.repository.findOneBy({ id: input.requestId })
                if (existing) {
                    await this.conversation(context, existing.id, 'contribute')
                    if (existing.createdById !== context.userId || (existing.projectId ?? null) !== input.projectId)
                        throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
                    return existing
                }
                return this.commands.execute<ChatConversationUpsertCommand, ChatConversation>(
                    new ChatConversationUpsertCommand({
                        id: input.requestId,
                        threadId: input.requestId,
                        title: input.title,
                        xpertId: context.hostId,
                        projectId: input.projectId ?? undefined,
                        createdById: context.userId,
                        status: 'idle',
                        from: 'platform'
                    })
                )
            })
            await this.threads.ensurePrimary(result)
            return this.target(context, result.id, result.threadId)
        }
        const conversation = await this.conversation(
            context,
            input.conversationId,
            input.type === 'locate' ? 'read' : input.type === 'rename' ? 'manage' : 'contribute'
        )
        if (input.threadId) {
            const thread = await this.threads.requireByThreadId(input.threadId)
            if (thread.conversationId !== conversation.id)
                throw new ForbiddenException(t('server-ai:Error.ConversationAccessDenied'))
        }
        switch (input.type) {
            case 'rename':
                if (input.threadId) {
                    // Atomic JSONB update preserves concurrent runtime metadata.
                    await this.threads.repository
                        .createQueryBuilder()
                        .update()
                        .set({
                            metadata: () =>
                                `jsonb_set(COALESCE(metadata, '{}'::jsonb), '{title}', to_jsonb(CAST(:title AS text)))`
                        })
                        .where({ threadId: input.threadId })
                        .setParameter('title', input.title)
                        .execute()
                } else await this.conversations.update(conversation.id, { title: input.title })
                return { renamed: true }
            case 'side-chat': {
                const thread = await this.threads.copyThread(input.threadId, {
                    mode: 'latest-sealed-reply',
                    requestId: input.requestId
                })
                return this.target(context, conversation.id, thread.threadId)
            }
            case 'branch': {
                const result = await this.commands.execute(
                    new ConversationBranchCommand(conversation.id, {
                        sourceThreadId: input.threadId,
                        afterMessageId: input.messageId,
                        requestId: input.requestId
                    })
                )
                return this.target(context, result.id, result.threadId)
            }
            case 'locate':
                return this.target(context, conversation.id, input.threadId, input.messageId)
            default:
                throw new BadRequestException(t('server-ai:ConversationMap.InvalidAction'))
        }
    }
    private async target(
        context: XpertResolvedViewHostContext,
        conversationId: string,
        threadId: string,
        messageId?: string
    ) {
        const resolved = await this.navigation.resolve(conversationId, context.hostId, { threadId, messageId })
        return {
            target: 'assistant.conversation' as const,
            ...resolved,
            preserveView: true,
            viewKey: 'platform.conversation-map__topics'
        }
    }
}
