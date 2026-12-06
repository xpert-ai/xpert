// Human decisions are persisted by the Pipeline service; this policy never approves automatically.
// The service rechecks the frozen assignment against live membership inside its decision transaction.
import { Injectable } from '@nestjs/common'
import { AGENT_PROJECT_ADAPTERS as refs, type ApprovalRule } from '@xpert-ai/contracts'
import {
    ProjectPipelineRuntimeAdapterProvider as Adapter,
    type ProjectPipelineOperationContext,
    type ProjectPipelinePolicyEvaluator
} from '@xpert-ai/plugin-sdk'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { projectApprovalSelection, projectApprovalOutcomes } from './project-approval.constants'

@Injectable()
@Adapter('policy', refs.approval)
export class AgentProjectApprovalPolicy implements ProjectPipelinePolicyEvaluator {
    readonly kind = 'policy' as const
    readonly ref = refs.approval
    constructor(private readonly access: ProjectAccessRuntimeService) {}

    async evaluate() {
        return { status: 'blocked' as const, code: 'HUMAN_DECISION_REQUIRED' }
    }

    decisionRecipientRoles(selection: string, approval?: ApprovalRule) {
        return selection === projectApprovalSelection && approval ? (['owner', 'manager', 'editor'] as const) : []
    }

    async authorizeDecision(
        context: ProjectPipelineOperationContext,
        input: Parameters<NonNullable<ProjectPipelinePolicyEvaluator['authorizeDecision']>>[1]
    ) {
        const previous = context.inputs.previous
        if (
            !input.approval ||
            input.candidateSelectionKey !== projectApprovalSelection ||
            !projectApprovalOutcomes.some((outcome) => outcome === input.outcome) ||
            previous?.kind !== 'evidence' ||
            previous.value.schemaRef !== refs.evidenceSchema
        )
            return false
        const [access] = await this.access.listReadable({ actor: context.actor, projectIds: [context.projectId] })
        return Boolean(access && !access.archived && ['owner', 'manager', 'editor'].includes(access.role))
    }
}
