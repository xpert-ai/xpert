// Invariants: use frozen assignments, never the viewer's identity. Display does not grant decision authority.
// Resolve each gate's policy independently; live eligibility cannot establish historical participation.
import { t } from 'i18next'
import { In, IsNull, type EntityManager } from 'typeorm'
import { User } from '@xpert-ai/server-core'
import {
    resolveI18nText,
    UserType,
    type ProjectPipelineNodeDefinition,
    type ProjectPipelineParticipant
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type {
    ProjectPipelineContext,
    ProjectPipelinePolicyEvaluator,
    ProjectPipelineResponsibilityContext
} from '@xpert-ai/plugin-sdk'
import { XpertProject } from '../../entities/project.entity'
import { approvalRecipients } from '../runtime/approval-recipients'

export type ParticipantPolicyResolver = (ref: string) => Pick<ProjectPipelinePolicyEvaluator, 'decisionRecipientRoles'>

export async function pipelineHumanParticipant(
    manager: EntityManager,
    context: ProjectPipelineContext,
    input: ProjectPipelineResponsibilityContext,
    roleKey: string,
    node: Extract<ProjectPipelineNodeDefinition, { kind?: 'human_gate' }>,
    resolvePolicy?: ParticipantPolicyResolver
): Promise<ProjectPipelineParticipant> {
    const participant: ProjectPipelineParticipant = {
        key: node.key,
        roleKey,
        label: resolveI18nText(node.label, RequestContext.getLanguageCode()) ?? node.key,
        nodeKeys: [node.key],
        kind: 'human',
        source: 'unrecorded',
        state: 'unrecorded',
        participants: [],
        issues: [],
        requiredAt: 'before_node'
    }
    if (input.historical) {
        participant.issues = [t('server-ai:Participant.HistoryUnrecorded')]
        return participant
    }
    const binding = input.binding?.roleBindings[node.candidateRoleKey]
    if (binding?.kind !== 'human' || !binding.approval) return participant
    participant.source = 'binding'
    participant.state = 'unknown'
    participant.issues = [t('server-ai:Participant.Unavailable')]
    if (!resolvePolicy) return participant
    try {
        const policy = resolvePolicy(node.policyRef)
        const project = await manager.findOne(XpertProject, {
            where: {
                id: context.projectId,
                tenantId: context.actor.tenantId,
                organizationId: context.actor.organizationId ?? IsNull()
            },
            select: ['id', 'ownerId', 'status'],
            loadEagerRelations: false
        })
        if (!project) return participant
        const eligible = await approvalRecipients(
            manager,
            { ...context.actor, projectId: context.projectId },
            project,
            policy.decisionRecipientRoles?.(binding.selectionKey, binding.approval),
            binding.approval
        )
        // Only read profiles of eligible scoped users; preserve unavailable assignments without exposing their profiles.
        const users = eligible.length
            ? await manager.find(User, {
                  where: { id: In(eligible), tenantId: context.actor.tenantId, isActive: true, type: UserType.USER },
                  select: ['id', 'firstName', 'lastName', 'imageUrl'],
                  loadEagerRelations: false
              })
            : []
        const profiles = new Map(users.map((user) => [user.id, user]))
        participant.participants = [...new Set([...(binding.approval.userIds ?? []), ...eligible])].sort().map((id) => {
            const user = profiles.get(id)
            return {
                id,
                name: user
                    ? [user.firstName, user.lastName].filter(Boolean).join(' ') || id
                    : t('server-ai:Participant.AccountUnavailable'),
                ...(user?.imageUrl ? { avatar: { url: user.imageUrl } } : {}),
                available: !!user,
                ...(!user ? { reason: t('server-ai:Participant.ApprovalUnavailable') } : {})
            }
        })
        participant.state = participant.participants.some((person) => person.available) ? 'ready' : 'invalid'
        participant.issues = participant.state === 'invalid' ? [t('server-ai:Participant.ApproversUnavailable')] : []
        return participant
    } catch {
        // Unavailable policy or identity storage must not erase the rest of the graph or imply a missing assignment.
        return participant
    }
}
