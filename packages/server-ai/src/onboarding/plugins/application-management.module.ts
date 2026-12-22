import { WorkspaceRuntimeModule } from '../../xpert-workspace/runtime/workspace-runtime.module'
import { ApplicationTeamService } from './application-team.service'
import { Xpert } from '../../xpert/xpert.entity'
import { AssistantSharingModule } from '../../xpert/sharing/sharing.module'
import { XpertMarketplaceModule } from '../../xpert-marketplace/xpert-marketplace.module'
import { AssistantAppointmentModule } from '../../assistant-appointment/assistant-appointment.module'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Organization } from '@xpert-ai/server-core'
import { XpertTemplateModule } from '../../xpert-template/xpert-template.module'
import { PluginResourceModule } from '../../plugin-resource/plugin-resource.module'
import { OnboardingApplicationCatalogService } from '../applications/onboarding-application-catalog.service'
import { OrganizationOnboardingScopeService } from '../organization/organization-onboarding-scope.service'
import { OrganizationOnboarding, UserOrganizationOnboarding } from '../organization/organization-onboarding.entity'
import { OrganizationOnboardingService } from '../organization/organization-onboarding.service'
import { ApplicationViewController, OrganizationViewHost } from './application-view.controller'
import { ApplicationViewProvider } from './application-view.provider'

const shared = [OrganizationOnboardingScopeService, OrganizationOnboardingService, OnboardingApplicationCatalogService]
@Module({
    imports: [
        CqrsModule,
        AssistantSharingModule,
        WorkspaceRuntimeModule,
        XpertMarketplaceModule,
        TypeOrmModule.forFeature([Xpert, Organization, OrganizationOnboarding, UserOrganizationOnboarding]),
        PluginResourceModule,
        AssistantAppointmentModule,
        XpertTemplateModule
    ],
    controllers: [ApplicationViewController],
    providers: [...shared, ApplicationTeamService, OrganizationViewHost, ApplicationViewProvider],
    exports: [...shared, ApplicationViewProvider]
})
export class ApplicationManagementPluginModule {}
