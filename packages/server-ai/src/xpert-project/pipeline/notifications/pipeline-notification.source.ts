// Candidate roles belong to the policy. Notifications never call authorizeDecision or execute a gate.
import { Injectable, OnModuleInit } from '@nestjs/common'
import { DataSource, IsNull } from 'typeorm'
import { approvalRecipients } from '../runtime/approval-recipients'
import { ProjectPipelineRuntimeAdapterRegistry } from '@xpert-ai/plugin-sdk'
import {
    projectPipelineBindingSchema,
    type ActionNotificationPresentation,
    type ActionNotificationSource
} from '@xpert-ai/contracts'
import {
    ActionNotificationSources,
    ActionNotificationSourceProvider,
    ActionNotificationRecipient
} from '../../../user-notification/actions/action-notification.sources'
import { XpertProject } from '../../entities/project.entity'
import {
    ProjectPipelineAttentionEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity
} from '../persistence/pipeline.entity'

@Injectable()
export class ProjectPipelineNotificationSource implements OnModuleInit, ActionNotificationSourceProvider {
    readonly key = 'project.pipeline.human'
    constructor(
        private readonly database: DataSource,
        private readonly adapters: ProjectPipelineRuntimeAdapterRegistry,
        private readonly sources: ActionNotificationSources
    ) {}
    onModuleInit() {
        this.sources.register(this)
    }

    reference(attention: ProjectPipelineAttentionEntity): ActionNotificationSource {
        return { type: 'action', provider: this.key, key: attention.id, version: String(attention.generation) }
    }

    async describe(attention: ProjectPipelineAttentionEntity) {
        const scope = {
            tenantId: attention.tenantId,
            organizationId: attention.organizationId ?? IsNull(),
            projectId: attention.projectId
        }
        const [project, instance, node, round] = await Promise.all([
            this.database.getRepository(XpertProject).findOneBy({
                id: attention.projectId,
                tenantId: attention.tenantId,
                organizationId: scope.organizationId
            }),
            this.database
                .getRepository(ProjectPipelineInstanceEntity)
                .findOneBy({ ...scope, id: attention.instanceId }),
            this.database
                .getRepository(ProjectPipelineNodeEntity)
                .findOneBy({ ...scope, id: attention.nodeInstanceId }),
            this.database.getRepository(ProjectPipelineRoundEntity).findOneBy({ ...scope, id: attention.roundId })
        ])
        if (!project || !instance || !node || !round || !attention.policyRef || !attention.candidateRoleKey) return null
        const run = await this.database.getRepository(ProjectPipelineRunEntity).findOneBy({ ...scope, id: round.runId })
        if (!run?.bindingSnapshot || instance.authority !== 'platform') return null
        const binding = projectPipelineBindingSchema.parse(run.bindingSnapshot)
        const candidate = binding.roleBindings[attention.candidateRoleKey]
        if (candidate?.kind !== 'human') return null
        const policy = this.adapters.resolve('policy', attention.policyRef, attention)
        const recipientIds = await approvalRecipients(
            this.database.manager,
            attention,
            project,
            policy.decisionRecipientRoles?.(candidate.selectionKey, candidate.approval),
            candidate.approval
        )
        const state: ActionNotificationPresentation['state'] =
            attention.state === 'resolved' && attention.decisionId
                ? 'handled'
                : attention.state === 'open' &&
                    project.status !== 'archived' &&
                    instance.currentRoundId === round.id &&
                    round.state === 'active' &&
                    node.disposition === 'active'
                  ? 'pending'
                  : 'closed'
        const presentation: ActionNotificationPresentation = {
            title: `${project.name} · ${instance.title} · ${node.projection.title}`.slice(0, 240),
            state,
            workbench: {
                target: 'project.pipelines',
                organizationId: attention.organizationId,
                projectId: attention.projectId,
                pipelineInstanceId: instance.id,
                pipelineRoundId: round.id,
                pipelineNodeId: node.id
            }
        }
        return { recipientIds, presentation }
    }

    async resolve(recipient: ActionNotificationRecipient, source: ActionNotificationSource) {
        const attention = await this.database.getRepository(ProjectPipelineAttentionEntity).findOneBy({
            tenantId: recipient.tenantId,
            id: source.key,
            kind: 'human'
        })
        if (!attention || this.reference(attention).version !== source.version) return null
        try {
            const current = await this.describe(attention)
            return current?.recipientIds.includes(recipient.userId) ? current.presentation : null
        } catch (error) {
            if (error instanceof Error && error.message === 'PIPELINE_ADAPTER_UNAVAILABLE') return null
            throw error
        }
    }
}
