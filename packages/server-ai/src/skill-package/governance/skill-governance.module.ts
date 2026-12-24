import { SkillAssistantDeliveryService } from './skill-assistant-delivery.service'
import { SkillParticipantsService } from './skill-participants.service'
import { SKILL_ASSISTANT_ADAPTERS } from './skill-assistant-delivery.adapters'
import { User } from '@xpert-ai/server-core'
import { SkillRepository } from '../../skill-repository/skill-repository.entity'
import { SkillManagementRuntimeService } from './skill-management-runtime.service'
import { SkillEngineeringRuntimeService } from './skill-engineering-runtime.service'
import { SkillUsageFeedbackCapabilityProvider } from './skill-usage-feedback.capability'
import { XpertAgentModule } from '../../xpert-agent/xpert-agent.module'
import { SkillRequestController } from './skill-request.controller'
import { SkillRequestService } from './skill-request.service'
import { CqrsModule } from '@nestjs/cqrs'
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertProjectMembership } from '../../xpert-project/entities/project-membership.entity'
import { XpertProjectAccessModule } from '../../xpert-project/project-access.module'
import { SkillRepositoryModule } from '../../skill-repository/skill-repository.module'
import { SkillSnapshotStoreModule } from './snapshot-store.module'
import {
    ManagedSkill,
    ManagedSkillSnapshot,
    SkillImprovementRequest,
    ManagedSkillAuthorOperation,
    ManagedSkillEvaluationSuite,
    ManagedSkillParticipantOperation
} from './skill-governance.entities'
import { SkillGitSourceService } from './skill-git-source.service'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillGovernanceController } from './skill-governance.controller'

import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { CapabilityVersionEntity } from '../../agent-evolution/entities/evolution.entities'
import { SkillImprovementController } from './skill-improvement.controller'
import { SkillImprovementService } from './skill-improvement.service'
import { SkillDeliveryPreparationService } from './skill-delivery-preparation.service'
import { SkillPipelineService } from './skill-pipeline.service'
import { SKILL_PIPELINE_ADAPTERS } from './skill-pipeline.adapters'
import { CommandHandlers } from './commands/handlers/index'
import { SkillEvaluationController } from './skill-evaluation.controller'
import { SkillEvaluationService } from './skill-evaluation.service'
import { SkillEvolutionProvider } from './skill-evolution.provider'
import { AgentEvolutionModule } from '../../agent-evolution/agent-evolution.module'
import { SandboxModule } from '../../sandbox/sandbox.module'
import { WorkspaceFilesRuntimeModule } from '../../shared/runtime/workspace-files-runtime.module'
import {
    SkillEngineeringManagementViewStrategy,
    SkillEngineeringViewStrategy
} from './skill-engineering-view.strategies'

@Module({
    imports: [
        CqrsModule,
        AgentEvolutionModule,
        SandboxModule,
        XpertAgentModule,
        WorkspaceFilesRuntimeModule,
        XpertProjectAccessModule,
        SkillRepositoryModule,
        SkillSnapshotStoreModule,
        TypeOrmModule.forFeature([
            User,
            SkillRepository,
            ManagedSkill,
            ManagedSkillSnapshot,
            XpertProject,
            XpertProjectMembership,
            SkillImprovementRequest,
            ManagedSkillAuthorOperation,
            ManagedSkillEvaluationSuite,
            ManagedSkillParticipantOperation,
            XpertAgentExecution,
            CapabilityVersionEntity
        ])
    ],
    controllers: [
        SkillRequestController,
        SkillGovernanceController,
        SkillImprovementController,
        SkillEvaluationController
    ],
    providers: [
        ...CommandHandlers,
        SkillParticipantsService,
        SkillManagementRuntimeService,
        SkillEngineeringRuntimeService,
        SkillEngineeringViewStrategy,
        SkillEngineeringManagementViewStrategy,
        SkillUsageFeedbackCapabilityProvider,
        SkillRequestService,
        SkillEvaluationService,
        SkillEvolutionProvider,
        SkillGitSourceService,
        SkillGovernanceService,
        SkillImprovementService,
        SkillDeliveryPreparationService,
        SkillPipelineService,
        SkillAssistantDeliveryService,
        ...SKILL_ASSISTANT_ADAPTERS,
        ...SKILL_PIPELINE_ADAPTERS
    ],
    exports: [
        SkillGovernanceService,
        SkillImprovementService,
        SkillManagementRuntimeService,
        SkillEngineeringRuntimeService
    ]
})
export class SkillGovernanceModule {}
