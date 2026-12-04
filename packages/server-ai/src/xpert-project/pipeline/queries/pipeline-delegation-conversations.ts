// Read-only history projection, never execution ancestry or permission to resume work.
// A conversation must be explicitly reserved for one node/round across the entire ledger.
import type { EntityManager } from 'typeorm'
import type { ProjectTaskContext } from '@xpert-ai/plugin-sdk'
import { ProjectPipelineNativeGrantEntity, ProjectPipelineOperationEntity } from '../persistence/pipeline.entity'

type Reservation = {
    executionId: string
    conversationId: string
    instanceId: string
    roundId: string
    nodeInstanceId: string
}

export async function pipelineDelegationConversations(
    manager: EntityManager,
    context: ProjectTaskContext,
    owners: Map<string, Set<string>>
): Promise<Map<string, Set<string>>> {
    const scope = {
        tenantId: context.actor.tenantId,
        organizationId: context.actor.organizationId,
        projectId: context.projectId
    }
    const read = async (byExecution: boolean, ids: string[]): Promise<Reservation[]> => {
        const grants = manager
            .getRepository(ProjectPipelineNativeGrantEntity)
            .createQueryBuilder('grant')
            .withDeleted()
            .select('grant.executionId', 'executionId')
            .addSelect('grant.conversationId', 'conversationId')
            .addSelect('grant.instanceId', 'instanceId')
            .addSelect('grant.roundId', 'roundId')
            .addSelect('grant.nodeInstanceId', 'nodeInstanceId')
            .where(scope)
            .andWhere('grant.consumedAt IS NOT NULL')
            .andWhere(`grant.${byExecution ? 'executionId' : 'conversationId'} IN (:...ids)`, { ids })
        const operations = manager
            .getRepository(ProjectPipelineOperationEntity)
            .createQueryBuilder('operation')
            .withDeleted()
            .select("operation.assistantIntent ->> 'executionId'", 'executionId')
            .addSelect("operation.assistantIntent ->> 'conversationId'", 'conversationId')
            .addSelect('operation.instanceId', 'instanceId')
            .addSelect('operation.roundId', 'roundId')
            .addSelect('operation.nodeInstanceId', 'nodeInstanceId')
            .where({ ...scope, kind: 'operation' })
            .andWhere('operation.dispatchStartedAt IS NOT NULL')
            .andWhere(
                `operation.assistantIntent ->> '${byExecution ? 'executionId' : 'conversationId'}' IN (:...ids)`,
                { ids }
            )
        if (byExecution) {
            grants.andWhere('grant.createdById = :userId', { userId: context.actor.userId })
            operations.andWhere("operation.context #>> '{actor,userId}' = :userId", { userId: context.actor.userId })
        }
        return [...(await grants.getRawMany<Reservation>()), ...(await operations.getRawMany<Reservation>())]
    }
    const result = new Map<string, Set<string>>()
    if (!owners.size) return result
    const seeds = await read(true, [...owners.keys()])
    if (!seeds.length) return result
    // Read every round, including ones outside a paginated card response. Reused/ambiguous
    // conversations cannot establish recovery ownership; direct execution links still work.
    const reservations = await read(false, [...new Set(seeds.map((item) => item.conversationId))])
    for (const seed of seeds) {
        if (
            reservations.some(
                (item) =>
                    item.conversationId === seed.conversationId &&
                    (item.instanceId !== seed.instanceId ||
                        item.roundId !== seed.roundId ||
                        item.nodeInstanceId !== seed.nodeInstanceId)
            )
        )
            continue
        const parents = result.get(seed.conversationId) ?? new Set<string>()
        for (const parentId of owners.get(seed.executionId) ?? []) parents.add(parentId)
        result.set(seed.conversationId, parents)
    }
    return result
}
