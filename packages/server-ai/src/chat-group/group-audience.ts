import { createHash } from 'node:crypto'
import type { EntityManager } from 'typeorm'
import type { GroupAccessService } from './group-access.service'
import { GroupParticipant } from './group.entity'

export function audienceKey(members: GroupParticipant[]) {
    const ids = members
        .map((m) => [m.id, m.kind, m.subjectId, m.role, m.runtimeConversationId, m.runtimeThreadId])
        .sort((a, b) => a[0].localeCompare(b[0]))
    return createHash('sha256').update(JSON.stringify(ids)).digest('hex')
}

// All human readers must still be organization members. The digest also binds Assistant runtime identities.
export async function groupAudience(
    tx: EntityManager,
    access: GroupAccessService,
    scope: { tenantId: string; organizationId: string },
    groupId: string
) {
    const members = await tx.findBy(GroupParticipant, { ...scope, groupId, active: true })
    const humans = members.filter((m) => m.kind === 'user')
    await Promise.all(humans.map((person) => access.user(scope, person.subjectId)))
    return { members, humans, digest: audienceKey(members) }
}
