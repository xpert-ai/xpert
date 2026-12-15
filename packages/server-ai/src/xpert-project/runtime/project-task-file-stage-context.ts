// Preserve the original file-stage constraints when an Agent summarizes a child task.
// The caller holds the Project lock; the persisted dispatch intent pins this context for retries.
import { projectTaskFileDeliverySchema, type ProjectTaskExecutionPurpose } from '@xpert-ai/contracts'
import type { AgentInvocationScope } from '@xpert-ai/plugin-sdk'
import type { EntityManager } from 'typeorm'
import { XpertProjectTask } from '../entities/project-task.entity'
import { assertOrdinaryTask } from '../services/project-task-ownership'
import { taskSpecification } from './project-task-evidence'
import { projectTaskRuntimeError } from './project-task-runtime.errors'

export async function fileStageParentContext(
    manager: EntityManager,
    task: XpertProjectTask,
    actor: Pick<AgentInvocationScope, 'tenantId' | 'organizationId'>,
    purpose: ProjectTaskExecutionPurpose
) {
    if (purpose.type !== 'implementation' || !purpose.coordination) return undefined
    const parent = await manager.getRepository(XpertProjectTask).findOne({
        where: {
            id: purpose.coordination.taskId,
            projectId: task.projectId,
            tenantId: actor.tenantId,
            organizationId: actor.organizationId
        },
        relations: ['steps']
    })
    if (!parent || parent.id !== task.parentTaskId || parent.kind !== 'summary')
        throw projectTaskRuntimeError('Evidence')
    assertOrdinaryTask(parent)
    const snapshot = taskSpecification(parent)
    if (snapshot.digest !== purpose.coordination.specificationDigest) throw projectTaskRuntimeError('Conflict')
    if (!parent.fileDelivery) return undefined
    return [
        'Original parent file-stage context (preserve these applicable constraints when carrying out the delegated child task):',
        JSON.stringify(
            {
                taskId: parent.id,
                specificationDigest: snapshot.digest,
                fileDelivery: projectTaskFileDeliverySchema.parse(parent.fileDelivery),
                specification: snapshot.specification
            },
            null,
            2
        ),
        'Use the explicit Project locations from this original context when child instructions merely say working directory. Keep Project paths distinct from Invocation delivery paths. Read referenced requirement files before implementation. Do not expand the authorized scope or accept the parent task yourself.'
    ].join('\n\n')
}
