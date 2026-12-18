import { groupAudience } from './group-audience'
import { EntityManager, IsNull } from 'typeorm'
import { AgentEventBinding, AgentEventInbox } from '../agent-event/agent-event.entity'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { GroupAccessService } from './group-access.service'
import { groupDenied } from './group.errors'

export async function checkMembers(tx: EntityManager, b: AgentEventBinding, access: GroupAccessService) {
    const route = b.groupTarget
    if (!route || route.revision !== b.revision || b.state !== 'enabled' || !b.capture) throw groupDenied()
    const { groupId } = route
    const scope = { tenantId: b.tenantId, organizationId: b.organizationId }
    const { members, humans, digest } = await groupAudience(tx, access, scope, groupId)
    const sender = members.find((x) => x.id === route.sender && x.kind === 'assistant' && x.subjectId === b.xpertId)
    if (!sender || !humans.some((x) => x.subjectId === b.userId && x.role === 'owner')) throw groupDenied()
    if (route.audience !== digest || !route.objective?.trim() || !route.candidates?.length) throw groupDenied()
    const grants = route.candidates
    const recipients = grants.map((grant) => {
        const target = members.find(
            (m) => m.kind === 'assistant' && m.id === grant.id && m.subjectId === grant.assistant
        )
        if (!target || target.id === sender.id) throw groupDenied()
        return target
    })
    if (!recipients.length) throw groupDenied()
    const team = [sender, ...recipients]
    for (const m of team) {
        const published = await access.assistant(m.subjectId)
        const date = m === sender ? b.publishedAt.toISOString() : grants.find((g) => g.id === m.id)?.published
        if (!date || published.workspaceId !== b.workspaceId || published.publishAt?.toISOString() !== date)
            throw groupDenied()
        if (
            !m.runtimeConversationId ||
            !m.runtimeThreadId ||
            !(await tx.existsBy(ChatConversation, {
                ...scope,
                id: m.runtimeConversationId,
                threadId: m.runtimeThreadId,
                purpose: 'group_assistant_runtime',
                xpertId: m.subjectId,
                projectId: b.projectId ?? IsNull()
            }))
        )
            throw groupDenied()
    }
    return { sender, recipients }
}

export function eventKey(binding: AgentEventBinding, receipt: string) {
    return 'event:' + binding.id + ':' + binding.revision + ':' + receipt
}

export async function checkGroupEvent(
    tx: EntityManager,
    access: GroupAccessService,
    group: ChatConversation,
    publication: string,
    owner: string
) {
    const [, bindingId, version, receiptId] = publication.split(':')
    const scope = { tenantId: group.tenantId, organizationId: group.organizationId }
    const binding = await tx.findOneBy(AgentEventBinding, {
        ...scope,
        id: bindingId,
        userId: owner,
        revision: Number(version),
        state: 'enabled',
        capture: true,
        xpertId: group.xpertId
    })
    if (!binding || binding.groupTarget?.groupId !== group.id || eventKey(binding, receiptId) !== publication)
        throw groupDenied()
    const receipt = await tx.findOneBy(AgentEventInbox, { ...scope, id: receiptId, binding: binding.id })
    if (
        !receipt ||
        receipt.conflictCount !== 0 ||
        !['processing', 'handled'].includes(receipt.state) ||
        receipt.event.bindingRevision !== binding.revision
    )
        throw groupDenied()
    await checkMembers(tx, binding, access)
}
