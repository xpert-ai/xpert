import type { EntityManager } from 'typeorm'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import type { ProjectPipelineOutputReference } from '@xpert-ai/contracts'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineNodeEntity,
    ProjectPipelineOperationEntity,
    ProjectPipelineRoundEntity
} from '../persistence/pipeline.entity'

/** Read accepted declared ports only; never infer deliverables from mutable workspace contents. */
export async function pipelineOutputIndex(
    manager: EntityManager,
    context: ProjectPipelineContext,
    round: ProjectPipelineRoundEntity
): Promise<ProjectPipelineOutputReference[]> {
    const scope = projectionScope(context)
    const nodes = await manager.find(ProjectPipelineNodeEntity, { where: { ...scope, roundId: round.id } })
    const operations = await manager.find(ProjectPipelineOperationEntity, {
        where: { ...scope, roundId: round.id, state: 'accepted' },
        order: { attempt: 'DESC' }
    })
    const outputs: ProjectPipelineOutputReference[] = []
    const selected = new Set<string>()
    for (const operation of operations) {
        const node = nodes.find((item) => item.id === operation.nodeInstanceId)
        if (
            !node ||
            selected.has(node.id) ||
            node.projection.state.lifecycle !== 'completed' ||
            node.projection.state.applicability !== 'selected' ||
            operation.receipt?.status !== 'succeeded' ||
            operation.completion?.status !== 'accepted' ||
            operation.context.work.generation !== round.generation ||
            operation.context.work.inputDigest !== round.inputDigest
        )
            continue
        selected.add(node.id)
        for (const [port, evidence] of Object.entries(operation.receipt.outputs)) {
            if (evidence.producerOperationId !== operation.id) continue
            outputs.push({
                key: `${operation.id}:${port}`,
                nodeInstanceId: node.id,
                nodeKey: node.nodeKey,
                operationId: operation.id,
                port,
                evidence: {
                    resolverRef: evidence.resolverRef,
                    objectKey: evidence.objectKey,
                    version: evidence.version,
                    digest: evidence.digest,
                    schemaRef: evidence.schemaRef,
                    producerOperationId: evidence.producerOperationId
                }
            })
        }
    }
    return outputs.sort((a, b) => a.key.localeCompare(b.key))
}
