import { projectTaskFileDeliverySchema } from '@xpert-ai/contracts'
import { CommandHandler, QueryBus, type ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { isDeepStrictEqual } from 'node:util'
import { EnsureProjectPipelineTaskCommand } from '../index'
import { ReadProjectPipelineOperationQuery } from '../../queries/index'
import { XpertProjectTask } from '../../entities/project-task.entity'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { pipelineAssistantTaskId } from '../../pipeline/runtime/pipeline-assistant-task'
import { projectTaskRuntimeError } from '../../runtime/project-task-runtime.errors'

@CommandHandler(EnsureProjectPipelineTaskCommand)
export class EnsureProjectPipelineTaskHandler implements ICommandHandler<EnsureProjectPipelineTaskCommand> {
    constructor(
        @InjectRepository(XpertProjectTask) private readonly tasks: Repository<XpertProjectTask>,
        private readonly queries: QueryBus
    ) {}

    async execute({ context: c, title, requirements, fileDelivery, description }: EnsureProjectPipelineTaskCommand) {
        const operation = await this.queries.execute(
            new ReadProjectPipelineOperationQuery(c, c.work.operationId, 'edit')
        )
        if (
            !operation.active ||
            !isDeepStrictEqual(operation.context.work, c.work) ||
            (operation.executor && !isDeepStrictEqual(operation.executor, c.executor))
        )
            throw projectTaskRuntimeError('Scope')
        if (fileDelivery) {
            fileDelivery = projectTaskFileDeliverySchema.parse(fileDelivery)
            if (fileDelivery.operationId !== c.work.operationId) throw projectTaskRuntimeError('Scope')
        }
        const scope = projectionScope(c)
        const taskId = pipelineAssistantTaskId(c, operation.id)
        // Insert-only replay never resets a summary that is already running or accepted.
        await this.tasks
            .createQueryBuilder()
            .insert()
            .values({
                ...scope,
                organizationId: c.actor.organizationId,
                id: taskId,
                createdById: c.actor.userId,
                name: title,
                title,
                description,
                requirements,
                fileDelivery,
                kind: 'summary',
                status: 'todo',
                controlKind: 'ordinary',
                assigneeXpertId: c.executor.xpertId
            })
            .orIgnore()
            .execute()
        const saved = await this.tasks.findOneByOrFail({ ...scope, id: taskId })
        if (
            saved.kind !== 'summary' ||
            saved.controlKind !== 'ordinary' ||
            saved.assigneeXpertId !== c.executor.xpertId ||
            !isDeepStrictEqual(saved.fileDelivery ?? null, fileDelivery ?? null)
        )
            throw projectTaskRuntimeError('Scope')
        return { taskId }
    }
}
