import { t } from 'i18next'
import { BadRequestException, Injectable } from '@nestjs/common'
import {
    AiModelTypeEnum,
    DefaultModelRole,
    LlmDefaultRole,
    PluginApplicationModelOption,
    PluginApplicationInitializeInput,
    PluginApplicationPreflight,
    TCopilotModel
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { CopilotRoleDefaultService } from '../../copilot/role-defaults/role-default.service'
import { ModelAccessPolicyService } from '../../model-access/policy/model-access-policy.service'
import { currentServiceOperation } from '../../shared/service-operation'
import type { ApplicationPrimaryHint } from './application-primary-hint'

export type ApplicationDefaultChoice = {
    selected: { option: PluginApplicationModelOption; config: TCopilotModel } | null
    hint?: ApplicationPrimaryHint
    excludedId?: string
}

@Injectable()
export class ApplicationPrimaryDefaults {
    constructor(
        private readonly defaults: CopilotRoleDefaultService,
        private readonly policy: ModelAccessPolicyService
    ) {}

    /** The role is resolved in the installing organization. Only the authorized catalog can supply a selectable ID. */
    async resolve(
        role: LlmDefaultRole,
        catalog: PluginApplicationModelOption[],
        compatible: PluginApplicationModelOption[]
    ): Promise<ApplicationDefaultChoice> {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = currentServiceOperation()?.subjectId ?? RequestContext.currentUserId()
        if (!tenantId || !organizationId || !userId)
            return { selected: null, hint: { inherited: false, issue: 'defaultAccess' } }

        const resolved = await this.defaults.resolve(tenantId, organizationId, role)
        const { binding } = resolved
        const inherited = resolved.sourceOrganizationId === null && !!(binding || resolved.disabled)
        if (!binding)
            return {
                selected: null,
                hint: { inherited, issue: resolved.disabled ? 'defaultDisabled' : 'defaultMissing' }
            }

        const { copilotId, model, modelType } = binding
        const match = catalog.find(
            (item) => item.copilotId === copilotId && item.model === model && item.modelType === modelType
        )
        const unavailable = (issue: NonNullable<ApplicationPrimaryHint['issue']>): ApplicationDefaultChoice => ({
            selected: null,
            hint: { inherited, issue },
            excludedId: match?.id
        })
        if (modelType !== AiModelTypeEnum.LLM) return unavailable('defaultAccess')
        const coverage = await this.policy.modelPlanCoverage({
            tenantId,
            organizationId,
            userId,
            copilotId,
            copilotModelId: model,
            modelType
        })
        if (!coverage) return unavailable('defaultAccess')
        if (!coverage.hasMembership) return unavailable('defaultMembership')
        if (!coverage.included) return unavailable('defaultPlan')
        if (!match) return unavailable('defaultAccess')
        const option = compatible.find((item) => item.id === match.id)
        if (!option) return unavailable('defaultCapability')
        return { selected: { option, config: structuredClone(binding) }, hint: { inherited } }
    }
}

/** Pin explicit selections, including today’s default. Only a validated role follows future changes. */
export function selectPrimaryModel(
    input: Pick<PluginApplicationInitializeInput, 'primaryModelId' | 'primaryModelRole'>,
    preflight: PluginApplicationPreflight & { primaryChoice?: ApplicationDefaultChoice },
    trusted?: TCopilotModel
) {
    const { primaryModelId: id, primaryModelRole: role } = input
    const required = preflight.modelRequirements.primary
    const invalid = () => new BadRequestException(t('server-ai:Error.ApplicationPrimaryModelRequired'))
    if (role && (id !== undefined || !required || trusted)) throw invalid()
    if (!required || trusted) {
        if (
            required &&
            !preflight.primaryModels.some(
                (item) => item.copilotId === trusted.copilotId && item.model === trusted.model
            )
        )
            throw invalid()
        return { primaryModel: trusted, primaryRole: undefined }
    }
    const selected = preflight.primaryChoice?.selected
    if (id === undefined) {
        if (!selected) throw invalid()
        return { primaryModel: selected.config, primaryRole: role ?? DefaultModelRole.Primary }
    }
    const option = preflight.primaryModels.find((item) => item.id === id)
    if (!option) throw invalid()
    const primaryModel =
        selected?.option.id === option.id
            ? selected.config
            : { copilotId: option.copilotId, model: option.model, modelType: option.modelType }
    return { primaryModel, primaryRole: undefined }
}
