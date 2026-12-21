import { CanActivate, Controller, Get, Injectable, UseGuards, UseInterceptors } from '@nestjs/common'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Permissions, TransformInterceptor } from '@xpert-ai/server-core'
import { ApplicationSetupController } from '../applications/application-setup.controller'
import { OrganizationOnboardingScopeService } from './organization-onboarding-scope.service'

@Injectable()
export class OrganizationApplicationsGuard implements CanActivate {
    constructor(private readonly scope: OrganizationOnboardingScopeService) {}
    async canActivate() {
        await this.scope.context(true)
        return true
    }
}

@Controller('organization/setup/apps/context')
@UseInterceptors(TransformInterceptor)
export class OrganizationApplicationsContextController {
    constructor(private readonly scope: OrganizationOnboardingScopeService) {}
    @Get()
    async context() {
        const { organization } = await this.scope.context(true)
        return { organization }
    }
}

@Controller('organization/setup/apps')
@UseGuards(OrganizationApplicationsGuard)
@UseInterceptors(TransformInterceptor)
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL)
export class OrganizationApplicationsController extends ApplicationSetupController {
    protected override readonly readOptions = { setup: true }
}
