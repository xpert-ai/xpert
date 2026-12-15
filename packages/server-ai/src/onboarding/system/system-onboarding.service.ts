import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    AiModelTypeEnum,
    DefaultModelRole,
    ITenantSetting,
    PermissionsEnum,
    SystemOnboardingProgress,
    SystemOnboardingStep
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { TenantSettingGetCommand, TenantSettingSaveCommand } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { SystemApplicationsScopeService } from './system-applications-scope.service'
import { applicationDefaultModel, applicationModelOptions } from '../../plugin-resource/application/application-models'

@Injectable()
export class SystemOnboardingService {
    constructor(
        private readonly scope: SystemApplicationsScopeService,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus
    ) {}

    async progress(): Promise<SystemOnboardingProgress> {
        const { organization } = await this.scope.context()
        if (!RequestContext.hasPermission(PermissionsEnum.SUPER_ADMIN_EDIT)) {
            throw new ForbiddenException(t('server-ai:Error.ApplicationOrganizationAccessDenied'))
        }
        const settings = await this.commands.execute<TenantSettingGetCommand, ITenantSetting>(
            new TenantSettingGetCommand()
        )
        const step = settings?.onboardingStep
        // Older incomplete installations can explicitly re-enter setup without losing existing data.
        return { organization, step: step === 'apps' || step === 'complete' ? step : 'model' }
    }

    async completeModel() {
        const progress = await this.assertScope()
        await this.assertPrimaryModel()
        return progress.step === 'complete' ? progress : this.save('apps', progress)
    }

    async finish() {
        const progress = await this.assertScope()
        if (progress.step === 'model') throw new BadRequestException(t('server-ai:Error.OnboardingModelRequired'))
        await this.assertPrimaryModel()
        return this.save('complete', progress)
    }

    private async assertScope() {
        const progress = await this.progress()
        if (RequestContext.getOrganizationId() !== progress.organization.id) {
            throw new ForbiddenException(t('server-ai:Error.SetupApplicationsDefaultOrganizationRequired'))
        }
        return progress
    }

    private async assertPrimaryModel() {
        const options = await applicationModelOptions(this.queries, AiModelTypeEnum.LLM)
        if (!(await applicationDefaultModel(this.queries, DefaultModelRole.Primary, options))) {
            throw new BadRequestException(t('server-ai:Error.OnboardingModelRequired'))
        }
    }

    private async save(
        step: SystemOnboardingStep,
        progress: SystemOnboardingProgress
    ): Promise<SystemOnboardingProgress> {
        await this.commands.execute(new TenantSettingSaveCommand({ onboardingStep: step }))
        return { ...progress, step }
    }
}
