import { BadRequestException } from '@nestjs/common'
import type { QueryBus } from '@nestjs/cqrs'
import {
    AiModelTypeEnum,
    DefaultModelRole,
    ICopilotWithProvider,
    IXpert,
    IXpertAgent,
    LlmDefaultRole,
    TChatOptions,
    TCopilotModel,
    TXpertTeamDraft,
    ModelFeature
} from '@xpert-ai/contracts'
import { t } from 'i18next'
import { z } from 'zod'
import { FindCopilotModelsQuery } from './queries/copilot-model-find.query'
import { AvailableLlmCopilot, findAvailableLlmSelection, findDefaultLlmSelection } from './llm-selection'
import { sanitizeAssistantModelSnapshot } from '../xpert/shared/assistant-model-selection.util'

export const llmRoleSchema = z.enum([DefaultModelRole.Primary, DefaultModelRole.Secondary, DefaultModelRole.Reasoning])
type Snapshots = NonNullable<TChatOptions['defaultModelSnapshots']>
type Team = Partial<IXpert>
type Requirements = Partial<Record<LlmDefaultRole, ModelFeature[]>>

/** Capability constraints belong to the Assistant's primary role, not independent child roles. */
export function primaryRequirements(
    team: Team,
    providers: readonly { key: string; requiredModelFeatures?: readonly ModelFeature[] }[] = []
): Requirements {
    const role = team.options?.modelSelection?.defaultModelRole
    if (!role) return {}
    const selected = new Set(team.options?.assistantCapabilities?.selected ?? [])
    const manifest = team.options?.templateDefinition?.manifest
    return {
        [role]: [
            ...new Set([
                ...(manifest?.execution?.modelFeatures ?? []),
                ...providers.flatMap((p) => (selected.has(p.key) ? (p.requiredModelFeatures ?? []) : []))
            ])
        ]
    }
}

function invalid() {
    throw new BadRequestException(t('server-ai:Error.AssistantModelInvalid'))
}
export function unavailableRole(role: LlmDefaultRole): never {
    throw new BadRequestException(
        t('server-ai:Error.DefaultRoleUnavailable', {
            role,
            defaultValue:
                'The default model for {{role}} is unavailable or incompatible. Check model settings and access.'
        })
    )
}

export function assertRoleBinding(role: LlmDefaultRole | undefined, model: TCopilotModel | null | undefined) {
    if (role !== undefined && (!llmRoleSchema.safeParse(role).success || model != null)) invalid()
}

/** A role and a fixed connection must not compete for the same authored position. */
export function draftModelRoles(draft: TXpertTeamDraft): Set<LlmDefaultRole> {
    const team = draft.team
    if (!team) return new Set()
    const main = team.options?.modelSelection?.defaultModelRole
    assertRoleBinding(main, team.copilotModel)
    if (main && (team.copilotModelId || team.agent?.copilotModelId)) invalid()
    assertRoleBinding(main, team.agent?.copilotModel)
    if (team.agent?.options?.defaultModelRole) invalid()
    const roles = new Set<LlmDefaultRole>()
    if (main) roles.add(main)
    for (const node of draft.nodes ?? []) {
        if (node.type !== 'agent') continue
        const role = node.entity.options?.defaultModelRole
        if (node.key === team.agent?.key) {
            if (role) invalid()
            assertRoleBinding(main, node.entity.copilotModel)
        }
        assertRoleBinding(role, node.entity.copilotModel)
        if ((role || (main && node.key === team.agent?.key)) && node.entity.copilotModelId) invalid()
        if (role) roles.add(role)
    }
    return roles
}

/** Keep the role on the team only. Clear both representations of the primary node and the ORM relation IDs. */
export function bindTeamRole(draft: TXpertTeamDraft, role: LlmDefaultRole) {
    const team = draft.team
    team.options = {
        ...team.options,
        modelSelection: {
            ...team.options?.modelSelection,
            allowedModels: team.options?.modelSelection?.allowedModels ?? [],
            defaultModelRole: role
        }
    }
    team.copilotModel = null
    team.copilotModelId = null
    const clear = (agent: Partial<IXpertAgent>) => {
        agent.copilotModel = null
        agent.copilotModelId = null
        if (agent.options?.defaultModelRole) delete agent.options.defaultModelRole
    }
    if (team.agent) clear(team.agent)
    for (const node of draft.nodes ?? []) if (node.type === 'agent' && node.key === team.agent?.key) clear(node.entity)
}

export function roleSnapshots(
    catalog: (AvailableLlmCopilot & { modelProvider?: object })[],
    roles: Iterable<LlmDefaultRole>,
    previous?: Snapshots,
    required: ModelFeature[] | Requirements = {}
): Snapshots {
    const result: Snapshots = {}
    for (const role of roles) {
        if (!llmRoleSchema.safeParse(role).success) invalid()
        const selection = previous
            ? findAvailableLlmSelection(catalog, previous[role])
            : findDefaultLlmSelection(catalog, role)
        if (!selection) unavailableRole(role)
        const entry = catalog.find((c) => c.id === selection.copilotId)
        const target = entry?.providerWithModels?.models?.find(
            (m) => m.model_type === AiModelTypeEnum.LLM && m.model === selection.model
        )
        const features = Array.isArray(required) ? required : (required[role] ?? [])
        if (
            !target ||
            entry.visibility === 'private' ||
            (entry.modelProvider && 'isValid' in entry.modelProvider && entry.modelProvider.isValid === false) ||
            !features.every(
                (feature) =>
                    target.features?.includes(feature) ||
                    (feature === ModelFeature.TOOL_CALL && target.features?.includes(ModelFeature.MULTI_TOOL_CALL))
            )
        )
            unavailableRole(role)
        result[role] = sanitizeAssistantModelSnapshot(selection)
    }
    return result
}

export async function loadRoleSnapshots(
    queries: Pick<QueryBus, 'execute'>,
    roles: Set<LlmDefaultRole>,
    previous?: Snapshots,
    required?: Requirements
) {
    if (!roles.size) return undefined
    const catalog = await queries.execute<FindCopilotModelsQuery, ICopilotWithProvider[]>(
        new FindCopilotModelsQuery(AiModelTypeEnum.LLM)
    )
    return roleSnapshots(catalog, roles, previous, required)
}

export function runRoles(team: Team, agents: Partial<IXpertAgent>[] = team.agents ?? []) {
    const roles = new Set<LlmDefaultRole>()
    const main = team.options?.modelSelection?.defaultModelRole
    if (main) roles.add(main)
    for (const agent of agents) if (agent.options?.defaultModelRole) roles.add(agent.options.defaultModelRole)
    return roles
}

/** A transient copy for the existing candidate and model-access checks. Never persist it as an authored binding. */
export function withResolvedPrimary<T extends Team>(team: T, snapshots: Snapshots | undefined): T {
    const role = team.options?.modelSelection?.defaultModelRole
    if (!role) return team
    const model = snapshots?.[role]
    if (!model) unavailableRole(role)
    assertRoleBinding(role, team.copilotModel)
    assertRoleBinding(role, team.agent?.copilotModel)
    return {
        ...team,
        copilotModel: model,
        options: { ...team.options, modelSelection: { ...team.options.modelSelection, defaultModelRole: undefined } }
    }
}
