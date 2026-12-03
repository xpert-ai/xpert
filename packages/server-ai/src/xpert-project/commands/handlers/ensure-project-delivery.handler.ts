import { ConflictException } from '@nestjs/common'
import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { ProjectPipelineRuntimeAdapterRegistry } from '@xpert-ai/plugin-sdk'
import { EnsureProjectDeliveryCommand } from '../index'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { ProjectPipelineInstanceEntity, ProjectPipelineRoundEntity } from '../../pipeline/persistence/pipeline.entity'
import { pipelineDigest, pipelineIdentity } from '../../pipeline/persistence/pipeline-identity'
import { ProjectPipelineCommandsService } from '../../pipeline/runtime/pipeline-commands.service'
import { projectDeliveryError } from '../../pipeline/runtime/project-delivery.errors'

@CommandHandler(EnsureProjectDeliveryCommand)
export class EnsureProjectDeliveryHandler implements ICommandHandler<EnsureProjectDeliveryCommand> {
    constructor(
        @InjectRepository(ProjectPipelineInstanceEntity)
        private readonly instances: Repository<ProjectPipelineInstanceEntity>,
        private readonly commands: ProjectPipelineCommandsService,
        private readonly adapters: ProjectPipelineRuntimeAdapterRegistry
    ) {}
    async execute({ context, input }: EnsureProjectDeliveryCommand) {
        const receipt = await this.commands.start(context, input)
        const scope = projectionScope(context)
        // Start is idempotent, but its original receipt can predate a subsequent round.
        for (let retry = 0; retry < 3; retry++) {
            const instance = await this.instances.findOneByOrFail({ ...scope, id: receipt.instanceId })
            const round = await this.instances.manager.findOneByOrFail(ProjectPipelineRoundEntity, {
                ...scope,
                id: instance.currentRoundId
            })
            const subject = await this.adapters
                .resolve('subject', instance.subject.resolverRef, context.actor)
                .resolve(context, instance.subject.objectKey)
            if (round.inputDigest === pipelineDigest([subject]))
                return {
                    instanceId: instance.id,
                    runId: instance.currentRunId,
                    roundId: round.id,
                    revision: instance.revision
                }
            try {
                return await this.commands.nextRound(context, {
                    instanceId: instance.id,
                    expectedRevision: instance.revision,
                    requestId: pipelineIdentity(context, 'delivery-round', instance.id, pipelineDigest([subject]))
                })
            } catch (error) {
                // Coordinator progress can race the optimistic revision. Retry only that conflict.
                if (!(error instanceof ConflictException)) throw error
                const response = error.getResponse()
                if (
                    typeof response !== 'object' ||
                    !('code' in response) ||
                    response.code !== 'ROUND_REVISION_CONFLICT' ||
                    retry === 2
                )
                    throw error
            }
        }
        throw projectDeliveryError('project_delivery_reconciliation_conflict')
    }
}
