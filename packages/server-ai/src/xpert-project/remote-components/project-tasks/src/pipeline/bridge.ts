import {
    projectPipelineResponsibilitiesSchema,
    projectPipelineOperationActionsSchema,
    type ProjectPipelineOperationAction
} from '@xpert-ai/contracts'
import { z } from 'zod'
import {
    projectPipelineNodePresentationSchema,
    projectPipelineDefinitionSchema,
    projectPipelineProjectionNodeSchema,
    projectPipelineProjectionEdgeSchema,
    projectPipelineJsonSchema,
    projectPipelineEvidenceRefSchema,
    projectPipelineStatisticsSchema,
    projectPipelineAnalyticsSchema,
    pipelineModelUsageStatisticsSchema,
    type ProjectPipelineAnalyticsInput,
    projectPipelineProviderActionsSchema,
    projectPipelineProviderActionViewSchema,
    sopHandoffEnvelopeSchema,
    sopHandoffEventSchema,
    sopHandoffExecutionReceiptSchema,
    type ProjectPipelineProviderActionCommand,
    type ProjectPipelineDecision,
    type ProjectPipelineEvidenceRef,
    resolveI18nText
} from '@xpert-ai/contracts'
import { graphSchema, request } from '../bridge'

export const summarySchema = z.object({
    id: z.string().uuid(),
    title: z.string(),
    authority: z.enum(['provider', 'platform']),
    ownerRef: z.string(),
    sourceKey: z.string(),
    revision: z.number(),
    updatedAt: z.string()
})
const clockSchema = z.object({ startedAt: z.string().datetime(), endedAt: z.string().datetime().nullable() }).nullable()
export const pipelineGraphSchema = z.object({
    clock: clockSchema.optional(),
    responsibilities: projectPipelineResponsibilitiesSchema.optional(),
    projectId: z.string().uuid(),
    instance: summarySchema,
    cursor: z.string(),
    definition: projectPipelineDefinitionSchema,
    runId: z.string().uuid(),
    roundId: z.string().uuid(),
    historical: z.boolean().default(false),
    historyComplete: z.boolean().default(true),
    snapshotAt: z.string().optional(),
    runState: z
        .enum(['pending', 'active', 'waiting', 'cancelling', 'completed', 'failed', 'cancelled', 'superseded'])
        .default('active'),
    actions: z
        .object({
            cancel: z.boolean(),
            retries: z.array(z.object({ nodeInstanceId: z.string().uuid(), operationId: z.string().uuid() }))
        })
        .default({ cancel: false, retries: [] }),
    round: z.object({ sequence: z.number(), generation: z.number(), state: z.string(), inputDigest: z.string() }),
    executionAttribution: z
        .object({ scope: z.literal('node_round'), unattributedCount: z.number().int().nonnegative() })
        .optional(),
    nodes: z.array(
        z.object({
            id: z.string().uuid(),
            projection: projectPipelineProjectionNodeSchema,
            taskIds: z.array(z.string().uuid()),
            executionIds: z.array(z.string().uuid()).optional()
        })
    ),
    edges: z.array(projectPipelineProjectionEdgeSchema),
    tasks: graphSchema,
    statistics: projectPipelineStatisticsSchema.optional(),
    dispatchEnabled: z.boolean().optional(),
    nodeWorkbench: z.object({ routeToExecutor: z.boolean().optional() }).optional(),
    permissions: z
        .object({ canEdit: z.boolean(), canManage: z.boolean() })
        .default({ canEdit: false, canManage: false }),
    attentions: z
        .array(
            z.object({
                id: z.string().uuid(),
                nodeInstanceId: z.string().uuid(),
                kind: z.enum(['human', 'unknown', 'blocked']),
                source: z.enum(['coordinator', 'provider_action', 'model_budget']).optional(),
                state: z.enum(['open', 'resolved', 'superseded']),
                revision: z.number().int().positive(),
                generation: z.number().int().positive(),
                inputDigest: z.string(),
                reasonCode: z.string(),
                outcomes: z.array(z.string()),
                inputEvidence: z.array(projectPipelineEvidenceRefSchema).default([])
            })
        )
        .default([]),
    refresh: z
        .object({
            state: z.enum(['queued', 'running', 'ready', 'not_found', 'failed']),
            errorCode: z.string().nullable(),
            updatedAt: z.string()
        })
        .nullable()
        .default(null)
})
type PipelineGraphResponse = z.output<typeof pipelineGraphSchema>
export type PipelineGraph = ReturnType<typeof localizePipelineGraph>
export type PipelineNode = PipelineGraph['nodes'][number]
export type PipelineSummary = z.output<typeof summarySchema>
/** Convert declaration copy to the current viewer language at the Remote View boundary. */
export function localizePipelineGraph(graph: PipelineGraphResponse, locale: string) {
    const text = (value: unknown, fallback: string) => resolveI18nText(value, locale) ?? fallback
    const definition = graph.definition
    const labels = {
        title: text(definition.title, definition.key),
        lanes: definition.lanes.map((lane) => ({ ...lane, label: text(lane.label, lane.key) })),
        stages: definition.stages.map((stage) => ({ ...stage, label: text(stage.label, stage.key) }))
    }
    if (definition.executionAuthority === 'provider') {
        return { ...graph, definition: { ...definition, ...labels } }
    }
    const nodes = definition.nodes.map((node) => {
        const label = node.label && text(node.label, node.key)
        if (node.kind !== 'human_gate') return { ...node, label }
        const outcomeLabels =
            node.outcomeLabels &&
            Object.fromEntries(Object.entries(node.outcomeLabels).map(([key, value]) => [key, text(value, key)]))
        return { ...node, label, outcomeLabels }
    })
    return { ...graph, definition: { ...definition, ...labels, nodes } }
}
export async function readPipelineAnalytics(input: ProjectPipelineAnalyticsInput) {
    return z
        .object({
            success: z.literal(true),
            data: z.object({
                data: projectPipelineAnalyticsSchema,
                dashboard: z.object({
                    cycles: z.array(
                        z.object({
                            id: z.string().uuid(),
                            state: z.string(),
                            rounds: z.number().int().nullable(),
                            clock: clockSchema
                        })
                    ),
                    deliveredUsage: pipelineModelUsageStatisticsSchema
                })
            })
        })
        .parse(await request('executeAction', { actionKey: 'pipeline-analytics', input: { window: input } })).data
}
export async function readProviderActions(instanceId: string, nodeInstanceId: string) {
    return z.object({ success: z.literal(true), data: projectPipelineProviderActionsSchema }).parse(
        await request('executeAction', {
            actionKey: 'pipeline-provider-actions',
            input: { instanceId, nodeInstanceId }
        })
    ).data
}
export async function submitProviderAction(input: ProjectPipelineProviderActionCommand) {
    return z
        .object({ success: z.literal(true), data: projectPipelineProviderActionViewSchema })
        .parse(await request('executeAction', { actionKey: 'pipeline-provider-action', input })).data
}
export async function listPipelines(after?: string, search?: string) {
    return z
        .object({
            success: z.literal(true),
            data: z.object({ items: z.array(summarySchema), next: z.string().nullable() })
        })
        .parse(await request('executeAction', { actionKey: 'pipeline-list', input: { after, search } })).data
}
export async function readPipeline(instanceId: string, roundId?: string) {
    return z.object({ success: z.literal(true), data: pipelineGraphSchema }).parse(
        await request('executeAction', {
            actionKey: 'pipeline-graph',
            input: { contractVersion: 2, includeClock: true, instanceId, ...(roundId ? { roundId } : {}) }
        })
    ).data
}
export async function refreshPipeline(instanceId: string) {
    return z
        .object({ success: z.literal(true), data: z.object({ status: z.enum(['queued', 'ready']) }) })
        .parse(await request('executeAction', { actionKey: 'pipeline-refresh', input: { instanceId } })).data
}
export async function decidePipeline(input: ProjectPipelineDecision) {
    return z
        .object({ success: z.literal(true), data: z.object({ decisionId: z.string().uuid() }) })
        .parse(await request('executeAction', { actionKey: 'pipeline-decision', input })).data
}
export async function nextPipelineRound(graph: PipelineGraph, requestId: string) {
    return z.object({ success: z.literal(true), data: z.object({ roundId: z.string().uuid() }) }).parse(
        await request('executeAction', {
            actionKey: 'pipeline-next-round',
            input: {
                instanceId: graph.instance.id,
                expectedRevision: graph.instance.revision,
                requestId
            }
        })
    ).data
}
export async function readPipelineEvidence(reference: ProjectPipelineEvidenceRef) {
    return z
        .object({ success: z.literal(true), data: projectPipelineJsonSchema })
        .parse(await request('executeAction', { actionKey: 'pipeline-evidence', input: reference })).data
}
export async function changePipelineLifecycle(graph: PipelineGraph, requestId: string, operationId?: string) {
    return z.object({ success: z.literal(true), data: z.object({ revision: z.number() }) }).parse(
        await request('executeAction', {
            actionKey: operationId ? 'pipeline-retry' : 'pipeline-cancel',
            input: {
                instanceId: graph.instance.id,
                requestId,
                ...(operationId
                    ? {
                          expectedRevision: graph.instance.revision,
                          operationId,
                          inputDigest: graph.round.inputDigest,
                          generation: graph.round.generation
                      }
                    : { runId: graph.runId })
            }
        })
    ).data
}

const roundSummarySchema = z.object({
    id: z.string().uuid(),
    runId: z.string().uuid(),
    sequence: z.number().int().positive(),
    generation: z.number().int().positive(),
    state: z.string(),
    current: z.boolean(),
    createdAt: z.string()
})
export type PipelineRoundSummary = z.output<typeof roundSummarySchema>
export async function readPipelineRounds(instanceId: string, after?: string) {
    return z
        .object({
            success: z.literal(true),
            data: z.object({ items: z.array(roundSummarySchema), next: z.string().nullable() })
        })
        .parse(
            await request('executeAction', {
                actionKey: 'pipeline-rounds',
                input: { instanceId, ...(after ? { after } : {}) }
            })
        ).data
}

export async function readProviderNodeDetails(instanceId: string, nodeInstanceId: string) {
    return z.object({ success: z.literal(true), data: projectPipelineNodePresentationSchema.nullable() }).parse(
        await request('executeAction', {
            actionKey: 'pipeline-provider-node-details',
            input: { instanceId, nodeInstanceId }
        })
    ).data
}

export async function readOperationActions(instanceId: string, nodeInstanceId: string) {
    return z.object({ success: z.literal(true), data: projectPipelineOperationActionsSchema }).parse(
        await request('executeAction', {
            actionKey: 'pipeline-operation-actions',
            input: { instanceId, nodeInstanceId }
        })
    ).data
}

const pipelineHandoffSchema = z
    .object({
        envelope: sopHandoffEnvelopeSchema,
        receipt: sopHandoffExecutionReceiptSchema.nullable(),
        events: z.array(sopHandoffEventSchema)
    })
    .nullable()
export type PipelineHandoff = z.output<typeof pipelineHandoffSchema>

export async function readPipelineHandoff(instanceId: string, roundId: string, nodeInstanceId: string) {
    return z.object({ success: z.literal(true), data: pipelineHandoffSchema }).parse(
        await request('executeAction', {
            actionKey: 'pipeline-handoff',
            input: { instanceId, roundId, nodeInstanceId }
        })
    ).data
}
export async function acceptPipelineHandoff(instanceId: string, roundId: string, nodeInstanceId: string) {
    return mutatePipelineHandoff('pipeline-handoff-accept', instanceId, roundId, nodeInstanceId)
}
export async function executePipelineHandoff(instanceId: string, roundId: string, nodeInstanceId: string) {
    return mutatePipelineHandoff('pipeline-handoff-execute', instanceId, roundId, nodeInstanceId)
}
async function mutatePipelineHandoff(
    actionKey: 'pipeline-handoff-accept' | 'pipeline-handoff-execute',
    instanceId: string,
    roundId: string,
    nodeInstanceId: string
) {
    return z.object({ success: z.literal(true), data: pipelineHandoffSchema }).parse(
        await request('executeAction', {
            actionKey,
            input: { instanceId, roundId, nodeInstanceId }
        })
    ).data
}
export async function submitOperationAction(input: ProjectPipelineOperationAction) {
    return z
        .object({ success: z.literal(true), data: z.object({ accepted: z.literal(true) }) })
        .parse(await request('executeAction', { actionKey: 'pipeline-operation-action', input })).data
}
