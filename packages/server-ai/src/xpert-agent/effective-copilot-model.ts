import { loadRoleSnapshots, runRoles, unavailableRole } from '../copilot/llm-defaults'
import type { QueryBus } from '@nestjs/cqrs'
import { IXpert, IXpertAgent, TChatOptions, TCopilotModel } from '@xpert-ai/contracts'

/**
 * Runtime selection replaces the root Assistant base model and Primary model.
 * Other Agents inherit the base only when they have no authored model.
 * Nested Assistants retain their own model configuration.
 */
export function resolveEffectiveCopilotModel(
    team: Partial<IXpert>,
    agent: Partial<IXpertAgent>,
    options: Pick<
        TChatOptions,
        'xpertId' | 'primaryAgentKey' | 'primaryCopilotModel' | 'primaryModelSource' | 'defaultModelSnapshots'
    >
): TCopilotModel | undefined {
    const inheritsSelection =
        options.xpertId === team.id &&
        (options.primaryModelSource === 'explicit' || options.primaryModelSource === 'preference')
    const role = team.options?.modelSelection?.defaultModelRole
    const base = role ? options.defaultModelSnapshots?.[role] : team.copilotModel
    const assistantModel = inheritsSelection ? (options.primaryCopilotModel ?? base) : base
    if (
        options.primaryCopilotModel &&
        options.primaryAgentKey &&
        options.xpertId === team.id &&
        options.primaryAgentKey === agent.key
    ) {
        return options.primaryCopilotModel
    }
    const own = agent.options?.defaultModelRole
    if (own) return options.defaultModelSnapshots?.[own] ?? unavailableRole(own)
    if (agent.copilotModel) return agent.copilotModel
    if (!assistantModel && role) unavailableRole(role)
    return assistantModel
}

/** Direct Agent calls and nested Assistants may introduce roles absent from the root graph. */
export async function resolveRunModel(queries: QueryBus, team: IXpert, agent: IXpertAgent, options: TChatOptions) {
    if (agent.copilotModel && !agent.options?.defaultModelRole)
        return resolveEffectiveCopilotModel(team, agent, options)
    const missing = runRoles(agent.options?.defaultModelRole ? {} : team, [agent])
    for (const role of missing) if (options.defaultModelSnapshots?.[role]) missing.delete(role)
    if (missing.size)
        options.defaultModelSnapshots = {
            ...options.defaultModelSnapshots,
            ...(await loadRoleSnapshots(queries, missing))
        }
    return resolveEffectiveCopilotModel(team, agent, options)
}
