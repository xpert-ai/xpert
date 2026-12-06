import { z } from 'zod'
import { getTaskViewState, request } from './bridge'
import type { PipelineGraph } from './pipeline/bridge'

const targetSchema = z.object({
    success: z.literal(true),
    data: z.union([
        z.object({
            target: z.enum(['assistant.execution', 'assistant.conversation']),
            projectId: z.string(),
            conversationId: z.string(),
            threadId: z.string(),
            executionId: z.string().optional(),
            xpertId: z.string().nullish()
        }),
        z.object({
            target: z.enum(['workbench.view', 'assistant.project']),
            viewKey: z.string(),
            selectionId: z.string(),
            projectId: z.string()
        })
    ])
})

const commandResultSchema = z.object({
    success: z.boolean(),
    code: z.string().optional(),
    message: z.string().optional()
})

export function pipelineReturnPosition(graph: PipelineGraph, attemptId: string, nodeId?: string, detail = false) {
    const parentId = graph.tasks.executions.find((attempt) =>
        attempt.delegations?.some((child) => child.id === attemptId)
    )?.id
    const owner = nodeId ?? graph.nodes.find((node) => node.executionIds?.includes(parentId ?? attemptId))?.id
    if (!owner || !graph.roundId) return undefined
    return {
        ...getTaskViewState(),
        initialTab: 'pipeline' as const,
        pipelineInstanceId: graph.instance.id,
        pipelineRoundId: graph.roundId,
        pipelineNodeId: owner,
        pipelineReturn: detail ? ('detail' as const) : ('canvas' as const)
    }
}

/** Resolve the authorized exact attempt and require the host to acknowledge navigation. */
export async function openTaskExecution(
    taskExecutionId: string,
    failureMessage: string,
    destination: 'execution' | 'conversation' = 'execution',
    returnPosition?: ReturnType<typeof pipelineReturnPosition>
) {
    const result = targetSchema.parse(
        await request('executeAction', {
            actionKey: 'execution-target',
            input: { taskExecutionId, destination }
        })
    )
    const payload =
        returnPosition &&
        (result.data.target === 'assistant.execution' || result.data.target === 'assistant.conversation')
            ? { ...result.data, parameters: returnPosition }
            : result.data
    const opened = commandResultSchema.safeParse(
        await request('invokeClientCommand', { commandKey: 'workbench.navigation.open', payload })
    )
    if (!opened.success) throw new Error(`${failureMessage} (invalid_response)`)
    if (!opened.data.success) {
        throw new Error(opened.data.message || `${failureMessage} (${opened.data.code || 'navigation_failed'})`)
    }
}
