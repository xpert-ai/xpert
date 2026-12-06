import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { JsonContains, Repository } from 'typeorm'
import { RequestContext, ProjectPipelineRuntimeAdapterRegistry } from '@xpert-ai/plugin-sdk'
import { CollectProjectPipelineTaskCommand } from '../index'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { ProjectPipelineOperationEntity } from '../../pipeline/persistence/pipeline.entity'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { pipelineAssistantTaskId } from '../../pipeline/runtime/pipeline-assistant-task'
import { pipelineAssistantIntentSchema } from '../../pipeline/runtime/pipeline-assistant-intent.schema'
import { projectTaskRuntimeError } from '../../runtime/project-task-runtime.errors'

const actor = () => ({
    tenantId: RequestContext.currentTenantId(),
    organizationId: RequestContext.getOrganizationId(),
    userId: RequestContext.currentUserId()
})

@CommandHandler(CollectProjectPipelineTaskCommand)
export class CollectProjectPipelineTaskHandler implements ICommandHandler<CollectProjectPipelineTaskCommand> {
    constructor(
        @InjectRepository(ProjectPipelineOperationEntity)
        private readonly operations: Repository<ProjectPipelineOperationEntity>,
        private readonly access: XpertProjectAccessService,
        private readonly adapters: ProjectPipelineRuntimeAdapterRegistry
    ) {}
    async execute({ projectId, conversationId, taskId }: CollectProjectPipelineTaskCommand) {
        const c = { projectId, actor: actor() }
        await this.access.assertCanRead(projectId)
        const operation = await this.operations.findOne({
            where: { ...projectionScope(c), assistantIntent: JsonContains({ conversationId }) },
            select: { id: true, context: true, handlerRef: true, assistantIntent: true }
        })
        if (!operation || pipelineAssistantTaskId(c, operation.id) !== taskId) return null
        await this.access.assertCanEdit(projectId)
        const intent = pipelineAssistantIntentSchema.parse(operation.assistantIntent)
        if ((intent.userId ?? operation.context.actor.userId) !== c.actor.userId) throw projectTaskRuntimeError('Scope')
        const context = {
            ...operation.context,
            actor: c.actor,
            executor: {
                userId: intent.userId,
                xpertId: intent.xpertId,
                workspaceId: intent.workspaceId,
                publishedVersion: intent.publishedVersion,
                executionId: intent.executionId,
                conversationId: intent.conversationId
            }
        }
        const adapter = this.adapters.resolve('assistant_operation', operation.handlerRef, c.actor)
        const outputs = await adapter.collect(context)
        if (!outputs) return { collected: false, cards: [] }
        return { collected: true, cards: (await adapter.resourceCards?.(context, outputs)) ?? [] }
    }
}
