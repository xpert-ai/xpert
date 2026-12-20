// Candidate roles belong to the policy. Notifications never call authorizeDecision or execute a gate.
import { HttpException, Injectable, OnModuleInit } from '@nestjs/common'
import { ProjectPipelineDecisionService } from '../runtime/pipeline-decision.service'
import { pipelineDigest } from '../persistence/pipeline-identity'
import { ProjectPipelineDecisionEntity, ProjectPipelineDefinitionEntity } from '../persistence/pipeline.entity'
import { humanDecisionSchema, resolveI18nText, type HumanDecisionResult } from '@xpert-ai/contracts'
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
        private readonly sources: ActionNotificationSources,
        private readonly decisions: ProjectPipelineDecisionService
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
        const parsed = projectPipelineBindingSchema.safeParse(run.bindingSnapshot)
        if (
            !parsed.success ||
            Object.values(parsed.data.executorBindings ?? {}).some(
                (executor) => executor.kind === 'assistant' && (!executor.appointmentId || !executor.selectionKey)
            )
        )
            return null
        const binding = parsed.data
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
        return { recipientIds, presentation, project, node, round, definitionId: run.definitionId }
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

    async delivery(recipient: ActionNotificationRecipient, source: ActionNotificationSource) {
        const attention = await this.database.getRepository(ProjectPipelineAttentionEntity).findOneBy({
            tenantId: recipient.tenantId,
            id: source.key,
            kind: 'human'
        })
        if (!attention || this.reference(attention).version !== source.version) return null
        const current = await this.describe(attention)
        if (
            !current?.recipientIds.includes(recipient.userId) ||
            !current.project.applicationInstallationId ||
            !attention.organizationId
        )
            return null
        const definition = await this.database
            .getRepository(ProjectPipelineDefinitionEntity)
            .findOneBy({ id: current.definitionId, tenantId: recipient.tenantId })
        const gate =
            definition?.definition.executionAuthority === 'platform'
                ? definition.definition.nodes.find((node) => node.key === current.node.nodeKey)
                : undefined
        const labels = gate?.kind === 'human_gate' ? gate.outcomeLabels : undefined
        const parsed = humanDecisionSchema.safeParse({
            type: 'human_decision',
            schemaVersion: 1,
            requestVersion: attention.revision,
            choices: attention.outcomes.map((key) => ({
                key,
                label: {
                    en_US: (resolveI18nText(labels?.[key], 'en-US') ?? key).slice(0, 100),
                    zh_Hans: (resolveI18nText(labels?.[key], 'zh-Hans') ?? key).slice(0, 100)
                }
            }))
        })
        return {
            organizationId: attention.organizationId,
            installationId: current.project.applicationInstallationId,
            presentation: current.presentation,
            decision: parsed.success ? parsed.data : undefined,
            decisionVersion: pipelineDigest([
                attention.id,
                attention.revision,
                attention.generation,
                attention.inputDigest
            ])
        }
    }

    async decide(
        recipient: ActionNotificationRecipient,
        source: ActionNotificationSource,
        input: { version: string; choice: string; commandId: string }
    ): Promise<HumanDecisionResult> {
        const current = await this.delivery(recipient, source)
        if (!current) return { status: 'forbidden' }
        const attention = await this.database
            .getRepository(ProjectPipelineAttentionEntity)
            .findOneByOrFail({ tenantId: recipient.tenantId, id: source.key })
        if (attention.decisionId) {
            const recorded = await this.database
                .getRepository(ProjectPipelineDecisionEntity)
                .findOneBy({ tenantId: recipient.tenantId, id: attention.decisionId })
            return {
                status: recorded?.outcome === input.choice ? 'already_recorded' : 'conflicting_choice',
                decisionId: attention.decisionId
            }
        }
        if (current.presentation.state !== 'pending') return { status: 'closed' }
        if (current.decisionVersion !== input.version) return { status: 'stale' }
        try {
            const result = await this.decisions.decide(
                {
                    actor: { ...recipient, organizationId: attention.organizationId },
                    projectId: attention.projectId
                },
                {
                    requestId: input.commandId,
                    attentionId: attention.id,
                    expectedRevision: attention.revision,
                    generation: attention.generation,
                    inputDigest: attention.inputDigest,
                    outcome: input.choice,
                    evidence: []
                }
            )
            return { status: 'recorded', decisionId: result.decisionId }
        } catch (error) {
            if (error instanceof HttpException && [401, 403, 404].includes(error.getStatus()))
                return { status: 'forbidden' }
            if (error instanceof HttpException && error.getStatus() === 409) return { status: 'stale' }
            throw error
        }
    }
}
