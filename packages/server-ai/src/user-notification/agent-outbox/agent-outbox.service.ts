// Only the runtime chooses the recipient and conversation. Re-authorize the same source on every delivery and read.
import { HttpException, Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    SecretTokenBindingType,
    UserType,
    type AgentOutputItem,
    getAgentMiddlewareNodes,
    isMiddlewareToolEnabled,
    type IWFNMiddleware,
    normalizeMiddlewareProvider,
    WorkflowNodeTypeEnum,
    type IXpert
} from '@xpert-ai/contracts'
import { RequestContext, type IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { IsNull } from 'typeorm'
import { AssertChatConversationAccessQuery } from '../../chat-conversation/queries/index'
import { AssertProjectAssistantAccessCommand } from '../../xpert-project/commands/index'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { digest, type Recipient } from '../notification-delivery.utils'
import { notificationError } from '../notification.errors'
import type { AgentOutputMessage } from '../notification.entities'
import { RuntimeMessageAccessService } from '../../handoff/runtime-messaging/runtime-message-access.service'

import { RoutedOutbox, type Selection } from './routed-outbox'
import { t } from 'i18next'
import { OutputStore } from '../output/output-store'
import {
    AGENT_OUTBOX,
    AGENT_OUTBOX_SOURCE,
    agentReminder,
    assistantOutputSchema,
    assistantSourceSchema,
    sendNotificationInput,
    type AssistantOutput
} from './agent-outbox.schema'

export type AgentOutboxContext = Pick<
    IAgentMiddlewareContext,
    'tenantId' | 'organizationId' | 'userId' | 'xpertId' | 'projectId' | 'conversationId' | 'threadId' | 'executionId'
>

export function hasPublishedOutbox(assistant: IXpert) {
    const graph = assistant.graph
    const agent = assistant.agent ?? graph?.nodes?.find((node) => node.type === 'agent')?.entity
    if (!graph || !agent?.key || assistant.active === false || assistant.latest === false) return false
    return getAgentMiddlewareNodes(graph, agent.key).some(
        (node) =>
            node.type === 'workflow' &&
            node.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE &&
            'provider' in node.entity &&
            typeof node.entity.provider === 'string' &&
            normalizeMiddlewareProvider(node.entity.provider) === AGENT_OUTBOX &&
            isMiddlewareToolEnabled((node.entity as IWFNMiddleware).tools?.send_notification)
    )
}

@Injectable()
export class AgentOutboxService {
    constructor(
        private readonly store: OutputStore,
        private readonly published: PublishedXpertAccessService,
        private readonly queries: QueryBus,
        private readonly commands: CommandBus,
        private readonly routed: RoutedOutbox,
        private readonly actors: RuntimeMessageAccessService
    ) {}

    async choices(context: AgentOutboxContext) {
        const { tenantId, organizationId, userId, xpertId, executionId, conversationId, projectId } = context
        if (!executionId || !conversationId || !xpertId || !organizationId || !tenantId || !userId) return []
        const choices = await this.routed.selections({
            tenantId,
            organizationId,
            userId,
            assistantId: xpertId,
            conversationId,
            projectId
        })
        if (!choices.length) return []
        const source = assistantSourceSchema.safeParse({
            assistantId: xpertId,
            conversationId,
            threadId: context.threadId,
            projectId: projectId ?? null
        })
        if (!source.success) return []
        try {
            await this.authorize(
                { tenantId, organizationId, userId },
                source.data as Required<typeof source.data>,
                'contribute',
                true
            )
        } catch (error) {
            if (error instanceof HttpException && [401, 403, 404].includes(error.getStatus())) return []
            throw error
        }
        return choices
    }

    send(context: AgentOutboxContext, input: unknown, toolCallId: string): ReturnType<OutputStore['storeAssistant']>
    send(
        context: AgentOutboxContext,
        input: unknown,
        toolCallId: string,
        choice: Selection | undefined
    ): ReturnType<OutputStore['storeAssistant']> | ReturnType<RoutedOutbox['submit']>
    async send(context: AgentOutboxContext, input: unknown, toolCallId: string, choice?: Selection) {
        const { tenantId, organizationId, userId, xpertId, conversationId, threadId, executionId } = context
        if (
            !organizationId ||
            !executionId ||
            typeof toolCallId !== 'string' ||
            !toolCallId.trim() ||
            toolCallId.length > 256
        )
            throw notificationError('unavailable')
        const scope = { tenantId, organizationId, userId }
        const content = sendNotificationInput.safeParse(input)
        if (!content.success) throw notificationError('invalid')
        const parsed = assistantSourceSchema.safeParse({
            assistantId: xpertId,
            projectId: context.projectId ?? null,
            conversationId,
            threadId
        })
        if (!parsed.success) throw notificationError('unavailable')
        const assistant = { ...parsed.data, ...content.data } as AssistantOutput
        await this.authorize(scope, assistant, 'contribute', !!choice)
        const key = digest([xpertId, conversationId, threadId, executionId, toolCallId])
        if (choice)
            return this.routed.submit(
                { ...scope, assistantId: xpertId, projectId: assistant.projectId },
                choice,
                assistant,
                executionId,
                key
            )
        return this.store.storeAssistant(scope, assistant, key, executionId)
    }

    async present(message: AgentOutputMessage, memberId: string): Promise<AgentOutputItem | null> {
        const parsed = assistantOutputSchema.safeParse(message.assistant)
        if (
            !parsed.success ||
            message.plugin !== AGENT_OUTBOX_SOURCE ||
            message.kind !== agentReminder.key ||
            message.bindingId !== null ||
            message.bindingRevision !== null ||
            message.reference.recipientId !== message.userId ||
            message.reference.key !== message.outputKey ||
            message.reference.kind !== message.kind
        )
            return null
        const source = parsed.data as AssistantOutput
        const sender = await this.authorize(message, source, 'read')
        return {
            id: memberId,
            title: [sender, source.title, source.message].join(' · '),
            action: {
                type: 'open_conversation',
                assistantId: source.assistantId,
                conversationId: source.conversationId,
                threadId: source.threadId
            }
        }
    }

    async presentRouted(
        message: AgentOutputMessage,
        memberId: string,
        channel: string
    ): Promise<AgentOutputItem | null> {
        const routed = await this.routed.resolve(message, channel)
        if (!routed) return null
        if (routed.test === true) return { id: memberId, title: t('server-ai:Notification.OutboxTest'), action: null }
        const { source, sender } = routed
        await this.actors.withControlActor(sender, () => this.authorize(sender, source, 'contribute', true))
        // A safe, administrator-authored notice may reach someone who cannot read the sender's conversation.
        // Only a successful independent check as that recipient enables a link or model-generated content.
        let author: string
        try {
            author = await this.authorize(message, source, 'read', true)
        } catch (error) {
            if (error instanceof HttpException && [401, 403, 404].includes(error.getStatus()))
                return { id: memberId, title: routed.notice, action: null }
            throw error
        }
        return {
            id: memberId,
            title:
                routed.content === 'authorized' || sender.userId === message.userId
                    ? [author, source.title, source.message].join(' · ')
                    : routed.notice,
            action: {
                type: 'open_conversation',
                assistantId: source.assistantId,
                conversationId: source.conversationId,
                threadId: source.threadId
            }
        }
    }

    private async authorize(
        scope: Recipient,
        source: Omit<AssistantOutput, 'title' | 'message'>,
        operation: 'read' | 'contribute',
        typed = false
    ) {
        const user = RequestContext.currentUser()
        const principal = RequestContext.currentApiPrincipal()
        const { assistantId, projectId, conversationId, threadId } = source
        if (
            user?.type !== UserType.USER ||
            user.id !== scope.userId ||
            user.tenantId !== scope.tenantId ||
            RequestContext.getOrganizationId() !== scope.organizationId ||
            (principal &&
                !(
                    principal.principalType === 'client_secret' &&
                    principal.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
                    principal.resourceScope?.kind === 'assistant' &&
                    principal.resourceScope.xpertId === assistantId
                ))
        )
            throw notificationError('denied')

        // A project member can run its published Assistant without independent authoring or catalog access.
        if (projectId) await this.commands.execute(new AssertProjectAssistantAccessCommand(projectId, assistantId))
        const assistant =
            projectId && !principal
                ? await this.published.getPublishedXpertInTenant(assistantId)
                : await this.published.getAccessiblePublishedXpert(assistantId)
        if (typed) {
            if (assistant.organizationId !== scope.organizationId || assistant.active === false)
                throw notificationError('denied')
            if (!hasPublishedOutbox(assistant)) throw notificationError('denied')
        }
        const conversation = await this.queries.execute(
            new AssertChatConversationAccessQuery(
                {
                    id: conversationId,
                    purpose: 'private',
                    threadId,
                    tenantId: scope.tenantId,
                    organizationId: scope.organizationId,
                    projectId: projectId ?? IsNull(),
                    ...(!projectId ? { createdById: scope.userId } : {})
                },
                operation
            )
        )
        if (!conversation.xpertId || !(await this.published.isPublishedXpertInFamily(conversation.xpertId, assistant)))
            throw notificationError('denied')
        return (
            (assistant.title || assistant.name)
                .replace(/[\p{Cc}\u2028\u2029]/gu, ' ')
                .slice(0, 32)
                .trim() || 'Assistant'
        )
    }
}
