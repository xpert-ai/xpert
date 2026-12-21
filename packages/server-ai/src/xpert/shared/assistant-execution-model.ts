import type { QueryBus } from '@nestjs/cqrs'
import {
    primaryRequirements,
    loadRoleSnapshots,
    runRoles,
    withResolvedPrimary,
    unavailableRole
} from '../../copilot/llm-defaults'
import {
    XpertTypeEnum,
    type IXpert,
    type IXpertAgentExecution,
    type TAssistantPrimaryModelSelection,
    type TChatRequest,
    type TChatRequestHuman
} from '@xpert-ai/contracts'
import type { AssistantModelSelectionService } from '../model-selection/index'

export function supportsAssistantPrimaryModelSelection(xpert: Partial<IXpert> | null | undefined): boolean {
    return xpert?.type !== XpertTypeEnum.Knowledge
}

/**
 * Task and chat selections share the same model id and audited snapshot.
 * Retry preserves the original selection source so base inheritance stays deterministic.
 */
export async function resolveAssistantExecutionModel(
    selectionService: Pick<AssistantModelSelectionService, 'resolveSelection'> | undefined,
    {
        request,
        xpert,
        runtimeAgentKey,
        input,
        sourceExecution,
        isDraft,
        primaryModelId
    }: {
        request: TChatRequest
        xpert: Partial<IXpert>
        runtimeAgentKey: string
        input: TChatRequestHuman | null
        sourceExecution: IXpertAgentExecution | null
        isDraft: boolean
        primaryModelId?: string
    }
): Promise<TAssistantPrimaryModelSelection | null> {
    const metadata = sourceExecution?.metadata
    const continuingSelection = (request.action === 'resume' || request.action === 'retry') && metadata?.primaryModelId
    if (
        isDraft ||
        !selectionService ||
        !supportsAssistantPrimaryModelSelection(xpert) ||
        !xpert.agent?.key ||
        (runtimeAgentKey !== xpert.agent.key && !primaryModelId && !continuingSelection)
    ) {
        return null
    }

    if (request.action === 'resume') {
        return selectionService.resolveSelection(xpert, {
            continuationModelId: metadata?.primaryModelId,
            continuationModelSnapshot: metadata?.primaryModelSnapshot,
            continuationSource: metadata?.primaryModelSource,
            ignorePreference: !metadata?.primaryModelId
        })
    }
    if (request.action === 'retry') {
        const selection = await selectionService.resolveSelection(xpert, {
            retryModelId: metadata?.primaryModelId,
            retryModelSnapshot: metadata?.primaryModelSnapshot,
            ignorePreference: !metadata?.primaryModelId
        })
        // A fallback must retain its own source; only a successful retry inherits origin.
        return selection.source === 'retry' && metadata?.primaryModelSource
            ? { ...selection, source: metadata.primaryModelSource }
            : selection
    }
    if (primaryModelId) {
        return selectionService.resolveSelection(xpert, { explicitModelId: primaryModelId, ignorePreference: true })
    }
    return selectionService.resolveSelection(xpert, {
        explicitModelId: typeof input?.model === 'string' ? input.model : undefined
    })
}

/** Resolve only from authorized catalog rows or trusted execution metadata, never from a submitted snapshot. */
export async function prepareAssistantRun(
    queries: Pick<QueryBus, 'execute'>,
    service: Parameters<typeof resolveAssistantExecutionModel>[0],
    args: Parameters<typeof resolveAssistantExecutionModel>[1],
    draft?: IXpert['draft'],
    providers?: Parameters<typeof primaryRequirements>[1]
) {
    const agents =
        args.isDraft && draft ? draft.nodes.flatMap((node) => (node.type === 'agent' ? [node.entity] : [])) : undefined
    const { xpert: team, runtimeAgentKey } = args
    const target =
        runtimeAgentKey !== team.agent?.key
            ? (agents ?? team.agents)?.find((a) => a.key === runtimeAgentKey)
            : undefined
    const independent =
        target &&
        !args.primaryModelId &&
        !args.sourceExecution?.metadata?.primaryModelId &&
        (target.copilotModel || target.copilotModelId || target.options?.defaultModelRole)
    const roles = independent ? runRoles({}, [target]) : runRoles(team, agents)
    const continuing = args.request.action === 'resume' || args.request.action === 'retry'
    const previous = continuing ? args.sourceExecution?.metadata?.defaultModelSnapshots : undefined
    const snapshots = await loadRoleSnapshots(
        queries,
        roles,
        previous,
        independent ? {} : primaryRequirements(team, providers)
    )
    const xpert = independent ? team : withResolvedPrimary(team, snapshots)
    const selection = await resolveAssistantExecutionModel(service, { ...args, xpert })
    const role = args.xpert.options?.modelSelection?.defaultModelRole
    if (role && continuing && args.sourceExecution?.metadata?.primaryModelId && selection?.source === 'fallback')
        unavailableRole(role)
    return { selection, snapshots }
}
