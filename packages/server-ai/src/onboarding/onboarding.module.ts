import {
    SystemApplicationViewController,
    MarketplaceApplicationViewController
} from './plugins/embedded-application-view.controller'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Organization } from '@xpert-ai/server-core'
import { PluginResourceModule } from '../plugin-resource/plugin-resource.module'
import {
    OrganizationApplicationsContextController,
    OrganizationApplicationsController,
    OrganizationApplicationsGuard
} from './organization/organization-applications.controller'
import { OrganizationOnboardingController } from './organization/organization-onboarding.controller'
import { ApplicationManagementPluginModule } from './plugins/application-management.module'
import { SystemApplicationsGuard, SystemApplicationsScopeService } from './system/system-applications-scope.service'
import {
    SystemApplicationsContextController,
    SystemApplicationsController
} from './system/system-applications.controller'
import { SystemOnboardingController } from './system/system-onboarding.controller'
import { SystemOnboardingService } from './system/system-onboarding.service'

@Module({
    imports: [
        CqrsModule,
        TypeOrmModule.forFeature([Organization]),
        ApplicationManagementPluginModule,
        PluginResourceModule
    ],
    controllers: [
        SystemOnboardingController,
        SystemApplicationViewController,
        MarketplaceApplicationViewController,
        SystemApplicationsContextController,
        SystemApplicationsController,
        OrganizationOnboardingController,
        OrganizationApplicationsContextController,
        OrganizationApplicationsController
    ],
    providers: [
        SystemOnboardingService,
        SystemApplicationsScopeService,
        SystemApplicationsGuard,
        OrganizationApplicationsGuard
    ]
})
export class OnboardingModule {}
