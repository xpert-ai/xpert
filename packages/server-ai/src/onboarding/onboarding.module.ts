import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Organization } from '@xpert-ai/server-core'
import { PluginResourceModule } from '../plugin-resource/plugin-resource.module'
import { OnboardingApplicationCatalogService } from './applications/onboarding-application-catalog.service'
import {
    OrganizationApplicationsContextController,
    OrganizationApplicationsController,
    OrganizationApplicationsGuard
} from './organization/organization-applications.controller'
import { OrganizationOnboardingScopeService } from './organization/organization-onboarding-scope.service'
import { OrganizationOnboardingController } from './organization/organization-onboarding.controller'
import { OrganizationOnboarding, UserOrganizationOnboarding } from './organization/organization-onboarding.entity'
import { OrganizationOnboardingService } from './organization/organization-onboarding.service'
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
        TypeOrmModule.forFeature([Organization, OrganizationOnboarding, UserOrganizationOnboarding]),
        PluginResourceModule
    ],
    controllers: [
        SystemOnboardingController,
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
        OrganizationOnboardingService,
        OrganizationOnboardingScopeService,
        OrganizationApplicationsGuard,
        OnboardingApplicationCatalogService
    ]
})
export class OnboardingModule {}
