import { t } from 'i18next'
import { z } from 'zod/v3'
import { IsNull, type EntityManager } from 'typeorm'
import type {
    ProjectPipelineContext,
    ProjectPipelineResponsibilityContext,
    ProjectPipelineSubjectResolver
} from '@xpert-ai/plugin-sdk'
import {
    projectPipelineResponsibilitiesSchema,
    resolveI18nText,
    type ProjectPipelineParticipant,
    type ProjectPipelineResponsibilities
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Xpert } from '../../../xpert/xpert.entity'
import { pipelineHumanParticipant, type ParticipantPolicyResolver } from './pipeline-human-participants'

/** Configured identities remain visible before tasks exist; a template's allowed kinds are not a binding. */
export async function pipelineParticipants(
    manager: EntityManager,
    context: ProjectPipelineContext,
    input: ProjectPipelineResponsibilityContext,
    resolvePolicy?: ParticipantPolicyResolver
) {
    const participants: ProjectPipelineParticipant[] = []
    for (const lane of input.definition.lanes) {
        const nodes =
            input.definition.executionAuthority === 'platform'
                ? input.definition.nodes.filter((node) => 'laneKey' in node && node.laneKey === lane.key)
                : []
        const slots = [...new Set(nodes.flatMap((node) => (node.kind === 'work' ? [node.executorSlot] : [])))]
        for (const slot of slots) {
            const executor = input.binding?.executorBindings?.[slot]
            if (!executor) continue
            const assistant =
                !input.historical &&
                executor.kind === 'assistant' &&
                z.string().uuid().safeParse(executor.selectionKey).success
                    ? await manager.findOne(Xpert, {
                          where: {
                              id: executor.selectionKey,
                              tenantId: context.actor.tenantId,
                              organizationId: context.actor.organizationId ?? IsNull()
                          },
                          select: ['id', 'name', 'title', 'version', 'avatar']
                      })
                    : null
            participants.push({
                key: slot,
                roleKey: lane.roleKey,
                nodeKeys: nodes
                    .filter((node) => node.kind === 'work' && node.executorSlot === slot)
                    .map((node) => node.key),
                kind: executor.kind,
                source: executor.kind === 'service' ? 'platform' : 'binding',
                state: input.historical
                    ? 'unrecorded'
                    : executor.kind === 'service' || assistant?.version
                      ? 'ready'
                      : 'unknown',
                participants: input.historical
                    ? []
                    : [
                          {
                              id: executor.selectionKey,
                              avatar: assistant?.avatar ?? undefined,
                              name:
                                  assistant?.title ||
                                  assistant?.name ||
                                  (executor.kind === 'service'
                                      ? (resolveI18nText(lane.label, RequestContext.getLanguageCode()) ?? lane.key)
                                      : executor.selectionKey),
                              available: executor.kind === 'service' || !!assistant?.version
                          }
                      ],
                issues: input.historical ? [t('server-ai:Participant.HistoryUnrecorded')] : [],
                requiredAt: 'before_start'
            })
        }
        const gates = nodes.filter((node) => node.kind === 'human_gate')
        for (const gate of gates)
            participants.push(
                await pipelineHumanParticipant(manager, context, input, lane.roleKey, gate, resolvePolicy)
            )
        if (!slots.length && !gates.length) {
            const bound = input.binding?.roleBindings[lane.roleKey]
            const allowed = input.definition.roles.find((role) => role.key === lane.roleKey)?.allowedKinds
            if (bound || allowed?.length === 1)
                participants.push({
                    key: lane.roleKey,
                    roleKey: lane.roleKey,
                    nodeKeys: nodes.map((node) => node.key),
                    kind: bound?.kind ?? allowed![0],
                    source: 'unrecorded',
                    state: 'unrecorded',
                    participants: [],
                    issues: [],
                    requiredAt: 'before_node'
                })
        }
    }
    return participants
}

/** Invalid or unavailable domain facts cannot become a missing-account diagnosis or an edit grant. */
export async function readPipelineResponsibilities(
    manager: EntityManager,
    context: ProjectPipelineContext,
    input: ProjectPipelineResponsibilityContext,
    resolver?: Pick<ProjectPipelineSubjectResolver, 'responsibilities'>,
    resolvePolicy?: ParticipantPolicyResolver
): Promise<ProjectPipelineResponsibilities> {
    const base = await pipelineParticipants(manager, context, input, resolvePolicy)
    let result: ProjectPipelineResponsibilities = { participants: base, results: [] }
    if (resolver?.responsibilities) {
        try {
            const domain = projectPipelineResponsibilitiesSchema.parse(await resolver.responsibilities(context, input))
            result = {
                participants: [
                    ...base.filter((item) => !domain.participants.some((other) => other.roleKey === item.roleKey)),
                    ...domain.participants
                ],
                results: domain.results
            }
        } catch {
            result.participants = base.map((item) =>
                item.kind === 'human'
                    ? {
                          ...item,
                          state: input.historical ? 'unrecorded' : 'unknown',
                          issues: [t('server-ai:Participant.Unavailable')]
                      }
                    : item
            )
        }
    }
    return {
        ...result,
        participants: result.participants.map((item) => {
            if (!item.configuration) return item
            const canEdit =
                item.configuration.canEdit &&
                input.canManage &&
                !input.historical &&
                (!input.closed || item.configuration.scope === 'domain')
            return {
                ...item,
                configuration: { ...item.configuration, canEdit, choices: canEdit ? item.configuration.choices : [] }
            }
        })
    }
}
