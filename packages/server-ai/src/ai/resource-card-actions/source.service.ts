// A group alias is only a locator. Reconstruct both halves of the binding and resolve a fresh
// projection as the current viewer. Never forward a private conversation or the author's identity.
import { Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    AGENT_WORKBENCH_SLOT,
    parseResourceCardContent,
    SecretTokenBindingType,
    type ResourceCardActionRequest
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ViewExtensionService } from '@xpert-ai/server-core'
import { DataSource } from 'typeorm'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { AssertChatConversationAccessQuery } from '../../chat-conversation/queries/conversation-assert-access.query'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { RefreshConversationResourceCardsCommand } from '../../chat-message/commands/refresh-resource-cards.command'
import { GroupAccessService } from '../../chat-group/group-access.service'
import { GroupParticipant } from '../../chat-group/group.entity'
import { groupDisplayBlock, groupDisplayContent } from '../../chat-group/group-display'
import { parseGroupCommunication } from '../../chat-group/group.schema'
import { GroupWorkbenchGuard } from '../groups/group-workbench.guard'
import { assertPublicXpertSessionConversationAccess } from '../../authorization/assistant-conversation-access'
import { assertWorkbenchPrincipal } from '../workbench-principal'
import { digest } from './action-result'

export type ActionSource = NonNullable<Awaited<ReturnType<ResourceCardSource['resolve']>>>

@Injectable()
export class ResourceCardSource {
    constructor(
        private readonly db: DataSource,
        private readonly access: GroupAccessService,
        private readonly host: GroupWorkbenchGuard,
        private readonly views: ViewExtensionService,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus
    ) {}

    private async groupSource(groupId: string, request: ResourceCardActionRequest) {
        if (request.conversationId && request.conversationId !== groupId) return null
        const { group, actor, scope } = await this.access.authorize(groupId)
        const main = await this.host.resolve(groupId)
        const message = await this.db
            .getRepository(ChatMessage)
            .findOneBy({ ...scope, id: request.messageId, conversationId: groupId, role: 'ai' })
        const origin = message?.groupPublicationId?.match(/^display:([a-f0-9-]{36})$/i)?.[1]
        if (!origin) return null
        const alias = groupDisplayContent(message.content).find((c) => c.id === request.cardId)
        if (
            alias?.type !== 'resource_card' ||
            !alias.data.actions?.some((a) => a.id === request.actionId && a.enabled !== false)
        )
            return null
        const { senderId } = parseGroupCommunication(message.groupCommunication)
        const member = await this.db
            .getRepository(GroupParticipant)
            .findOneBy({ ...scope, groupId, id: senderId, active: true, kind: 'assistant' })
        if (!member?.runtimeConversationId || !member.runtimeThreadId) return null
        const sender = await this.access.assistant(member.subjectId)
        if (!sender.publishAt) return null
        const runtime = await this.db.getRepository(ChatConversation).findOneBy({
            ...scope,
            id: member.runtimeConversationId,
            threadId: member.runtimeThreadId,
            purpose: 'group_assistant_runtime',
            xpertId: member.subjectId
        })
        if (!runtime || (runtime.projectId ?? null) !== main.projectId) return null
        return {
            main,
            runtime,
            origin,
            groupScope: { group, actor, scope, sequence: message.sequence, senderId, publishedAt: sender.publishAt }
        }
    }

    private async privateSource(conversationId: string, request: ResourceCardActionRequest) {
        const grant = RequestContext.currentApiPrincipal()
        if (
            grant &&
            (grant.principalType !== 'client_secret' ||
                grant.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
                grant.requestedUserId !== RequestContext.currentUserId())
        )
            return null
        const runtime = await this.queries.execute(
            new AssertChatConversationAccessQuery({ id: conversationId }, 'contribute')
        )
        if (!runtime?.xpertId || runtime.purpose !== 'private' || !runtime.threadId) return null
        if (grant) {
            assertWorkbenchPrincipal(grant, runtime)
            const source = grant.grantSource
            if (source?.kind === 'project' && source.projectId !== runtime.projectId) return null
            if (source?.kind === 'conversation' && source.conversationId !== runtime.id) return null
        }
        await assertPublicXpertSessionConversationAccess(runtime, this.queries)
        const main = { assistantId: runtime.xpertId, conversationId: runtime.id, projectId: runtime.projectId ?? null }
        return { runtime, main, origin: request.messageId, groupScope: null }
    }

    private privateActor() {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = RequestContext.currentUserId()
        return tenantId && organizationId && userId ? { tenantId, organizationId, userId } : null
    }

    async resolve(request: ResourceCardActionRequest) {
        // Group admission rejects Assistant credentials. Private ChatKit sessions have their own
        // Assistant and conversation checks, independent of the group credential policy.
        const principal = request.groupId ? this.access.scope() : this.privateActor()
        if (!principal) return null
        const ref = request.groupId
            ? await this.groupSource(request.groupId, request)
            : request.conversationId
              ? await this.privateSource(request.conversationId, request)
              : null
        if (!ref) return null
        const { main, runtime, origin, groupScope } = ref
        if (
            (request.assistantId && request.assistantId !== main.assistantId) ||
            runtime.tenantId !== principal.tenantId ||
            runtime.organizationId !== principal.organizationId
        )
            return null
        const original = await this.db.getRepository(ChatMessage).findOneBy({
            tenantId: principal.tenantId,
            organizationId: principal.organizationId,
            id: origin,
            conversationId: runtime.id,
            role: 'ai'
        })
        if (!original?.executionId || (original.createdInThreadId && original.createdInThreadId !== runtime.threadId))
            return null
        const candidates = [
            ...(Array.isArray(original.events) ? original.events : []),
            ...(Array.isArray(original.content) ? original.content : [])
        ]
        const card = candidates
            .slice(0, 2048)
            .reverse()
            .map(parseResourceCardContent)
            .find((c) => c && (groupScope ? groupDisplayBlock(c)?.id === request.cardId : c.id === request.cardId))
        if (!card || card.data.open.target !== 'workbench.view') return null
        const offer = card.data.actions?.find((a) => a.id === request.actionId)
        if (!offer || offer.enabled === false) return null
        const { viewKey } = card.data.open
        const manifests = await this.views.listSlotViews('agent', main.assistantId, AGENT_WORKBENCH_SLOT, {
            runtimeScope: { conversationId: main.conversationId, projectId: main.projectId }
        })
        const view = manifests.find((v) => v.key === viewKey && v.visible !== false)
        const plugin = view?.source?.plugin
        if (!plugin) return null
        const [fresh] = await this.commands.execute(
            new RefreshConversationResourceCardsCommand(
                runtime,
                runtime.threadId,
                [{ ...card, messageId: original.id, executionId: original.executionId }],
                plugin
            )
        )
        const open = fresh?.data.open
        if (
            !open ||
            open.target !== 'workbench.view' ||
            open.viewKey !== viewKey ||
            (groupScope && open.selectionId !== card.data.resource.id) ||
            fresh.id !== card.id ||
            fresh.data.revision === undefined
        )
            return null
        const live = fresh.data.actions?.find((a) => a.id === offer.id)
        if (!live || live.enabled === false || live.confirmation !== offer.confirmation) return null
        const required = new Set([...(offer.requiredScopes ?? []), ...(live.requiredScopes ?? [])])
        if ((required.has('group') && !groupScope) || (required.has('project') && !main.projectId)) return null
        const assistant = await this.access.assistant(main.assistantId)
        if (!assistant.publishAt) return null
        const version = digest(
            principal,
            main,
            assistant.publishAt,
            groupScope?.actor.id,
            groupScope?.sequence,
            groupScope?.senderId,
            groupScope?.publishedAt,
            runtime.id,
            original.id,
            original.executionId,
            request.messageId,
            request.cardId,
            plugin,
            fresh.data
        )
        return { principal, groupScope, main, version, plugin, offer, live, card: fresh.data }
    }
}
