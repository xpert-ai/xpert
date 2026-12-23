import { ChatConversationThreadService } from './conversation-thread.service'
import { isRuntimeChatMessage } from '@xpert-ai/contracts'
import type { IXpert, WorkbenchAssistantConversationResolution } from '@xpert-ai/contracts'
import { ForbiddenException, Injectable, Optional } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { HasProjectTaskConversationQuery } from '../xpert-project/queries/has-project-task-conversation.query'
import { ChatConversationService } from './conversation.service'
import type { ChatConversation } from './conversation.entity'
import { directExternalAssistantIds } from '../xpert/shared/template/index'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { XpertProjectXpertBindingService } from '../xpert-project/services/project-xpert-binding.service'

type ConversationAnchor = { threadId?: string; messageId?: string }

@Injectable()
export class WorkbenchAssistantConversationNavigationService {
    constructor(
        private readonly conversationService: ChatConversationService,
        private readonly projectAccessService: XpertProjectAccessService,
        private readonly xpertBindingService: XpertProjectXpertBindingService,
        private readonly queryBus: QueryBus,
        @Optional() private readonly threads?: ChatConversationThreadService
    ) {}

    async resolve(
        conversationId: string,
        requesterXpertId: string,
        anchor: ConversationAnchor = {}
    ): Promise<WorkbenchAssistantConversationResolution> {
        const conversation = await this.conversationService.assertAccess(conversationId)
        return this.resolveTarget(conversation, requesterXpertId, anchor, 'delegation')
    }

    // Project members can browse ordinary conversations across bound Assistants.
    // This resolution must never be used to issue or revalidate a delegated credential.
    async resolveProjectRead(
        conversationId: string,
        requesterXpertId: string,
        projectId: string,
        anchor: ConversationAnchor = {}
    ) {
        const conversation = await this.conversationService.assertAccess(conversationId)
        if (!projectId || conversation.projectId !== projectId || conversation.purpose !== 'private') {
            throw navigationDenied()
        }
        const resolution = await this.resolveTarget(conversation, requesterXpertId, anchor, 'project-read')
        return { conversation, resolution }
    }

    private async resolveTarget(
        conversation: ChatConversation,
        requesterXpertId: string,
        anchor: ConversationAnchor,
        mode: 'project-read' | 'delegation'
    ): Promise<WorkbenchAssistantConversationResolution> {
        const normalizedRequesterXpertId = normalizeRequiredId(requesterXpertId)
        const threadId = normalizeRequiredId(anchor.threadId ?? conversation.threadId)
        if (mode === 'project-read' || anchor.threadId || anchor.messageId) {
            if (!this.threads) throw navigationDenied()
            const thread = await this.threads.requireByThreadId(threadId)
            if (thread.conversationId !== conversation.id) throw navigationDenied()
            if (anchor.messageId) {
                const visible = await this.threads.findVisibleMessages(threadId, { where: { id: anchor.messageId } })
                if (
                    !visible.items.some(
                        (message) =>
                            message.id === anchor.messageId &&
                            !isRuntimeChatMessage(message) &&
                            (message.role === 'human' || message.role === 'ai')
                    )
                )
                    throw navigationDenied()
            }
        }
        const targetXpertId = normalizeRequiredId(conversation.xpertId)
        const projectId = normalizeOptionalId(conversation.projectId)
        const tenantId = normalizeRequiredId(conversation.tenantId)
        const organizationId = normalizeOptionalId(conversation.organizationId)
        const xpertScope = { tenantId, organizationId }

        let memberRead = false
        if (projectId) {
            const [requester, target] = await Promise.all([
                this.projectAccessService.assertCanReadXpert(projectId, normalizedRequesterXpertId),
                this.projectAccessService.assertCanReadXpert(projectId, targetXpertId)
            ])
            if (mode === 'project-read') {
                if (
                    requester.project.tenantId !== tenantId ||
                    (requester.project.organizationId ?? null) !== organizationId
                )
                    throw navigationDenied()
                memberRead = requester.role !== 'assistant' && target.role !== 'assistant'
            }
        }

        const [requesterXpert, targetXpert] = await Promise.all([
            this.xpertBindingService.resolveCurrentById(normalizedRequesterXpertId, xpertScope),
            this.xpertBindingService.resolveCurrentById(targetXpertId, xpertScope)
        ])
        if (!requesterXpert || !targetXpert) {
            throw navigationDenied()
        }

        const isExternalAssistant = !this.xpertBindingService.isSameXpert(requesterXpert, targetXpert)
        if (
            isExternalAssistant &&
            !memberRead &&
            !(await this.isConnectedExternalAssistant(requesterXpert, targetXpert, projectId))
        ) {
            const linkedTask =
                projectId &&
                (await this.queryBus.execute(
                    new HasProjectTaskConversationQuery(
                        projectId,
                        conversation.id,
                        normalizedRequesterXpertId,
                        targetXpertId
                    )
                ))
            if (!linkedTask) throw navigationDenied()
        }

        return {
            conversationId: conversation.id,
            threadId,
            xpertId: targetXpert.id,
            projectId,
            isExternalAssistant,
            ...(anchor.messageId ? { messageId: anchor.messageId } : {})
        }
    }

    // Read navigation follows required Assistant edges; runtime tool grants remain direct-only.
    // Conversation access, tenant scope and Project membership are checked independently.
    private async isConnectedExternalAssistant(requesterXpert: IXpert, targetXpert: IXpert, projectId: string | null) {
        const scope = {
            tenantId: requesterXpert.tenantId,
            organizationId: requesterXpert.organizationId
        }
        const queue = [{ xpert: requesterXpert, depth: 0 }]
        const visited = new Set([requesterXpert.id])
        let remaining = 32
        while (queue.length) {
            const { xpert, depth } = queue.shift()!
            const agentKey = resolvePrimaryAgentKey(xpert)
            if (!agentKey || depth >= 8) continue
            for (const id of directExternalAssistantIds(xpert, agentKey)) {
                if (visited.has(id)) continue
                if (remaining-- <= 0) return false
                visited.add(id)
                const candidate = await this.xpertBindingService.resolveCurrentById(id, scope)
                if (
                    !candidate ||
                    candidate.tenantId !== scope.tenantId ||
                    (candidate.organizationId ?? null) !== (scope.organizationId ?? null)
                )
                    continue
                if (projectId) {
                    try {
                        await this.projectAccessService.assertCanReadXpert(projectId, candidate.id)
                    } catch (error) {
                        if (error instanceof ForbiddenException) continue
                        throw error
                    }
                }
                if (this.xpertBindingService.isSameXpert(candidate, targetXpert)) return true
                if (id !== candidate.id && visited.has(candidate.id)) continue
                visited.add(candidate.id)
                queue.push({ xpert: candidate, depth: depth + 1 })
            }
        }
        return false
    }
}

function resolvePrimaryAgentKey(xpert: IXpert) {
    return xpert.agent?.key ?? xpert.graph?.nodes.find((node) => node.type === 'agent')?.key ?? null
}

function normalizeRequiredId(value?: string | null) {
    const normalized = value?.trim()
    if (!normalized) {
        throw navigationDenied()
    }
    return normalized
}

function normalizeOptionalId(value?: string | null) {
    return value?.trim() || null
}

function navigationDenied() {
    return new ForbiddenException('This Assistant conversation is not available from the current Workbench.')
}
