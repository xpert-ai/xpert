import { BadRequestException } from '@nestjs/common'
import { WorkflowNodeTypeEnum, type TXpertTeamDraft } from '@xpert-ai/contracts'
import { t } from 'i18next'

export function checkVisiblePrimaryAgent(draft: TXpertTeamDraft, reason: string) {
    const agent = draft.nodes.find((node) => node.type === 'agent' && node.key === draft.team.agent?.key)
    if (agent?.type !== 'agent') throw new BadRequestException(t('server-ai:Error.TemplateCapabilityDraftInvalid'))
    const options = agent.entity.options
    const available = !options?.hidden && !options?.structuredOutputMethod
    return { available, reason: available ? undefined : reason }
}

/** Interactive middleware may only be attached to a visible primary Agent with free-form output. */
export function validatePrimaryAgentConnections(draft: TXpertTeamDraft, provider: string, reason: string) {
    const keys = new Set(
        draft.nodes
            .filter(
                (node) =>
                    node.type === 'workflow' &&
                    node.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE &&
                    'provider' in node.entity &&
                    node.entity.provider === provider
            )
            .map((node) => node.key)
    )
    for (const edge of draft.connections) {
        if (edge.type !== 'workflow' || !keys.has(edge.to.split('/')[0])) continue
        if (edge.from !== draft.team.agent?.key || !checkVisiblePrimaryAgent(draft, reason).available) {
            throw new BadRequestException(reason)
        }
    }
    return []
}
