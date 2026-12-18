import type { ChatGroupMessage } from '@xpert-ai/contracts'
import { DataSource, In } from 'typeorm'
import type { ChatConversation } from '../chat-conversation/conversation.entity'
import { ChatMessage } from '../chat-message/chat-message.entity'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import type { GroupMessageRecipient, GroupParticipant } from './group.entity'

export const outputAnchor = (key?: string | null) => key?.match(/^(?:output|display):([0-9a-f-]{36})$/i)?.[1]
export const toolExecution = (key?: string | null) => key?.match(/^tool:([0-9a-f-]{36}):/i)?.[1]

type Origin = Pick<ChatMessage, 'id' | 'conversationId' | 'executionId'>
type Run = Pick<XpertAgentExecution, 'id' | 'threadId' | 'xpertId'>
type Link = Pick<GroupParticipant, 'id' | 'subjectId' | 'runtimeThreadId' | 'runtimeConversationId'>

/** Never attribute a historical execution to a different Assistant occupying the same participant slot.
 * The detail endpoint independently checks access and the full conversation relationship.
 */
export function projectsRun(member: Link, run?: Run, origin?: Origin) {
    return (
        !!run &&
        !!member.runtimeThreadId &&
        !!member.runtimeConversationId &&
        run.xpertId === member.subjectId &&
        run.threadId === member.runtimeThreadId &&
        (!origin || (origin.executionId === run.id && origin.conversationId === member.runtimeConversationId))
    )
}

/** Batch the page's private references. No private IDs or execution contents are added to the snapshot. */
export async function currentRuntimeLinks(
    db: DataSource,
    group: ChatConversation,
    members: GroupParticipant[],
    messages: ChatMessage[],
    receipts: GroupMessageRecipient[]
) {
    const scope = { tenantId: group.tenantId, organizationId: group.organizationId }
    const participants = new Map(members.filter((m) => m.active && m.kind === 'assistant').map((m) => [m.id, m]))
    const publication = new Map(messages.map((m) => [m.id, m.groupPublicationId]))
    const anchors = messages.flatMap((m) => outputAnchor(m.groupPublicationId) ?? [])
    const rows = anchors.length
        ? await db.getRepository(ChatMessage).find({
              select: { id: true, conversationId: true, executionId: true },
              where: { ...scope, role: 'ai', id: In(anchors) }
          })
        : []
    const outputs = new Map(rows.map((m) => [m.id, m]))
    const deliveries = new Map(receipts.map((r) => [r.messageId + ':' + r.participantId, r.executionId]))
    const ids = new Set([
        ...rows.flatMap((m) => m.executionId ?? []),
        ...messages.flatMap((m) => toolExecution(m.groupPublicationId) ?? []),
        ...receipts.flatMap((r) => r.executionId ?? [])
    ])
    const executions = ids.size
        ? await db.getRepository(XpertAgentExecution).find({
              select: { id: true, threadId: true, xpertId: true },
              where: { ...scope, id: In([...ids]) }
          })
        : []
    const runs = new Map(executions.map((r) => [r.id, r]))
    return (message: ChatGroupMessage): ChatGroupMessage => {
        const { senderId, runtimeEvent } = message.communication
        const key = publication.get(message.id)
        const origin = outputs.get(outputAnchor(key) ?? '')
        const runtimeParticipantIds = message.runtimeParticipantIds?.filter((id) => {
            const member = participants.get(id)
            if (!member) return false
            if (senderId === id && !runtimeEvent)
                return projectsRun(member, runs.get(origin?.executionId ?? toolExecution(key) ?? ''), origin)
            const receiptRun = deliveries.get(message.id + ':' + id)
            if (!receiptRun || (runtimeEvent && runtimeEvent.consumerExecutionId !== receiptRun)) return false
            return projectsRun(member, runs.get(receiptRun))
        })
        return { ...message, runtimeParticipantIds }
    }
}
