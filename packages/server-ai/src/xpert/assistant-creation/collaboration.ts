import { ForbiddenException } from '@nestjs/common'
import type { Xpert } from '../xpert.entity'
import type { XpertService } from '../xpert.service'
import type { PublishedXpertAccessService } from '../published-access/published-xpert-access.service'
import { editableDraft } from '../assistant-settings/projection'
import { attachExternalExpert } from '../assistant-settings/settings-delegation.utils'
import { draftRevision } from '../shared/draft-revision'
import { review } from './approval'
import type { Origin } from './actor'

/** Build a chat link for an assistant whose publication and access have already been checked. */
export function trial(entry: Pick<Xpert, 'id' | 'slug'>) {
    return '/chat/x/' + encodeURIComponent(entry.slug || entry.id) + '/c'
}

/**
 * Request approval for a specific creator draft and published collaborator. Recheck the collaborator
 * on resume and save only the creator's draft. The live graph changes when its author publishes.
 */
export async function proposeCollaboration(
    origin: Origin,
    creator: Xpert,
    childId: string,
    digest: string | undefined,
    access: PublishedXpertAccessService,
    xperts: XpertService
) {
    if (creator.id !== origin.creator || creator.options?.pendingPublication || creator.id === childId)
        throw new ForbiddenException()
    const child = await access.getAccessiblePublishedXpert(childId, { relations: ['agent', 'copilotModel'] })
    if (
        !child.publishAt ||
        !child.latest ||
        child.active === false ||
        child.workspaceId !== creator.workspaceId ||
        child.organizationId !== origin.organizationId ||
        child.tenantId !== origin.tenantId ||
        child.options?.pendingPublication
    )
        throw new ForbiddenException()
    const source = editableDraft(creator)
    const revision = draftRevision(creator)
    if (source.nodes.some((n) => n.type === 'xpert' && n.entity.id === child.id))
        return { outcome: 'already-configured', revision }
    const { draft: ignored, ...published } = child
    const proposed = attachExternalExpert(source, published, source.team.agent.key)
    const decision = await review(
        origin,
        'add_assistant_collaborator',
        {
            creator: creator.id,
            title: creator.title,
            revision,
            collaborator: child.id,
            collaboratorTitle: child.title,
            version: child.version,
            childRevision: draftRevision(child)
        },
        digest
    )
    if (decision) return decision
    const current = await access.getAccessiblePublishedXpert(childId)
    if (draftRevision(current) !== draftRevision(child) || current.workspaceId !== child.workspaceId)
        throw new ForbiddenException()
    const next = await xperts.saveSettingsDraft(creator, proposed, revision)
    return { outcome: 'collaboration-draft', revision: next, settings: '/chat/assistant-settings/' + creator.id }
}
