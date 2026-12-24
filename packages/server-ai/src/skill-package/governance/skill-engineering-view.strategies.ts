import { ForbiddenException, Injectable } from '@nestjs/common'
import { SKILL_ENGINEERING_MIDDLEWARE_NAME, SKILL_FEEDBACK_MIDDLEWARE_NAME } from '@xpert-ai/contracts'
import {
    SkillEngineeringManagementRuntimeCapability,
    SkillEngineeringRuntimeCapability,
    type SkillEngineeringApi,
    type SkillEngineeringManagementApi
} from '@xpert-ai/plugin-sdk'
import { ViewOperations } from '@xpert-ai/server-core'
import { SkillManagementRuntimeService } from './skill-management-runtime.service'
import { SkillEngineeringRuntimeService } from './skill-engineering-runtime.service'
import { scopedSkillEngineeringApi } from './skill-invocation'
import { ViewCapabilityStrategy } from '../../view-extension/view-capability-strategy.decorator'
import type { ViewCapabilityStrategyContext } from '../../view-extension/view-capability-strategy.registry'

function denied(): never {
    throw new ForbiddenException()
}

type SkillStrategyContext = ViewCapabilityStrategyContext & SkillStrategyServices

function skillBindings(context: SkillStrategyContext) {
    const coordinator =
        context.resolvedProvider === SKILL_ENGINEERING_MIDDLEWARE_NAME &&
        context.requiredFeature === 'skill_engineering.coordinate'
    const feedback =
        context.resolvedProvider === SKILL_FEEDBACK_MIDDLEWARE_NAME &&
        context.requiredFeature === 'skill_engineering.feedback'
    if (!coordinator && !feedback) return

    const api = scopedSkillEngineeringApi(context.skills, () => context.scope)
    const operations: Partial<SkillEngineeringApi> = {}
    const management: Partial<SkillEngineeringManagementApi> = {}
    const project = (id: string) => (context.scope.projectId && id === context.scope.projectId ? id : denied())
    if (context.view.operation === ViewOperations.ReadData) {
        operations.mine = api.mine
        operations.recentReads = (id) => api.recentReads(project(id))
        operations.verificationExecutions = api.verificationExecutions
        if (coordinator) {
            operations.catalog = api.catalog
            operations.get = api.get
            operations.requests = api.requests
            if (context.view.screen === 'setup')
                management.registrationOptions = (id) => context.management.registrationOptions(project(id))
        }
    } else if (context.view.operation === ViewOperations.ExecuteAction && context.view.actionKey) {
        operations.feedback = api.feedback
        operations.choose = api.choose
        operations.verify = api.verify
        if (coordinator) operations.triage = api.triage
        if (coordinator && context.projectAccess?.canManage && context.scope.projectId) {
            const projectId = context.scope.projectId
            management.register = (input) =>
                context.management.register({ ...input, engineeringProjectId: project(input.engineeringProjectId) })
            management.freezeEvaluation = (id, input) => context.management.freezeEvaluation(id, input, projectId)
        }
    }
    return { operations, management }
}

type SkillStrategyServices = {
    skills: SkillEngineeringRuntimeService
    management: SkillManagementRuntimeService
}

@Injectable()
@ViewCapabilityStrategy(SkillEngineeringRuntimeCapability.id)
export class SkillEngineeringViewStrategy implements SkillStrategyServices {
    constructor(
        readonly skills: SkillEngineeringRuntimeService,
        readonly management: SkillManagementRuntimeService
    ) {}

    bind(context: ViewCapabilityStrategyContext) {
        return skillBindings({ ...context, skills: this.skills, management: this.management })?.operations
    }
}

@Injectable()
@ViewCapabilityStrategy(SkillEngineeringManagementRuntimeCapability.id)
export class SkillEngineeringManagementViewStrategy implements SkillStrategyServices {
    constructor(
        readonly skills: SkillEngineeringRuntimeService,
        readonly management: SkillManagementRuntimeService
    ) {}

    bind(context: ViewCapabilityStrategyContext) {
        return skillBindings({ ...context, skills: this.skills, management: this.management })?.management
    }
}
