// Hold the Project lock across domain configuration so a new round cannot supersede the supplied scope.
// The domain owns eligibility, optimistic revision, idempotency and the assignment audit record.
import { ConflictException, ForbiddenException } from '@nestjs/common'
import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { t } from 'i18next'
import {
    projectPipelineBindingSchema,
    projectPipelineDefinitionSchema,
    projectPipelineSubjectVersionSchema
} from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import { ProjectPipelineRuntimeAdapterRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { ConfigureProjectPipelineParticipantCommand } from '../configure-project-pipeline-participant.command'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineDefinitionEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity
} from '../../pipeline/persistence/pipeline.entity'
import { pipelineCommandCapability } from '../../pipeline/runtime/pipeline-command-authority'
import { lockPipelineProject } from '../../pipeline/runtime/pipeline-transaction'

@CommandHandler(ConfigureProjectPipelineParticipantCommand)
export class ConfigureProjectPipelineParticipantHandler implements ICommandHandler<ConfigureProjectPipelineParticipantCommand> {
    constructor(
        @InjectRepository(ProjectPipelineInstanceEntity)
        private readonly instances: Repository<ProjectPipelineInstanceEntity>,
        private readonly access: ProjectAccessRuntimeService,
        private readonly adapters: ProjectPipelineRuntimeAdapterRegistry
    ) {}

    async execute({ context, input }: ConfigureProjectPipelineParticipantCommand): Promise<{ accepted: true }> {
        const denied = () => new ForbiddenException(t('server-ai:Participant.ReadOnly'))
        if (
            !pipelineCommandCapability('configure').allowed ||
            RequestContext.currentUserId() !== context.actor.userId ||
            RequestContext.currentTenantId() !== context.actor.tenantId ||
            (RequestContext.getOrganizationId() ?? null) !== (context.actor.organizationId ?? null)
        )
            throw denied()
        const readable = await this.access.listReadable({ actor: context.actor, projectIds: [context.projectId] })
        const access = readable.find((item) => item.projectId === context.projectId)
        if (!access?.canManage || access.archived) throw denied()
        await this.instances.manager.transaction(async (manager) => {
            await lockPipelineProject(manager, context)
            const stale = () => new ConflictException(t('server-ai:Participant.Stale'))
            const scope = projectionScope(context)
            const instance = await manager.findOneBy(ProjectPipelineInstanceEntity, { ...scope, id: input.instanceId })
            if (!instance || instance.currentRoundId !== input.roundId || instance.authority !== 'platform')
                throw stale()
            const round = await manager.findOneBy(ProjectPipelineRoundEntity, {
                ...scope,
                id: input.roundId,
                runId: instance.currentRunId
            })
            if (!round || round.runId !== instance.currentRunId) throw stale()
            const run = await manager.findOneBy(ProjectPipelineRunEntity, {
                ...scope,
                id: round.runId,
                instanceId: instance.id
            })
            if (!run) throw stale()
            const record = await manager.findOneBy(ProjectPipelineDefinitionEntity, { ...scope, id: run.definitionId })
            if (!record) throw stale()
            const definition = projectPipelineDefinitionSchema.parse(record.definition)
            if (definition.executionAuthority !== 'platform') throw denied()
            const adapter = this.adapters.resolve('subject', definition.subjectResolverRef, context.actor)
            if (!adapter.configureParticipant) throw denied()
            await adapter.configureParticipant(
                context,
                {
                    instanceId: instance.id,
                    roundId: round.id,
                    subjects: z
                        .array(projectPipelineSubjectVersionSchema)
                        .min(1)
                        .max(100)
                        .parse(round.subjectVersionSet),
                    definition,
                    binding: run.bindingSnapshot ? projectPipelineBindingSchema.parse(run.bindingSnapshot) : null,
                    historical: false,
                    closed: !['active', 'pending', 'waiting'].includes(run.state) || round.state !== 'active',
                    canManage: true
                },
                input
            )
        })
        return { accepted: true }
    }
}
