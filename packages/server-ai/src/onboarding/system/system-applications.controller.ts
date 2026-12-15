import { Controller, Get, UseGuards, UseInterceptors } from '@nestjs/common'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Permissions, TransformInterceptor } from '@xpert-ai/server-core'
import { ApplicationSetupController } from '../applications/application-setup.controller'
import { SystemApplicationsGuard, SystemApplicationsScopeService } from './system-applications-scope.service'

@Controller('system/setup/apps/context')
@UseInterceptors(TransformInterceptor)
export class SystemApplicationsContextController {
    constructor(private readonly scope: SystemApplicationsScopeService) {}
    @Get()
    context() {
        return this.scope.context()
    }
}

/** Initial system setup retains its persisted default-organization boundary. */
@Controller('system/setup/apps')
@UseGuards(SystemApplicationsGuard)
@UseInterceptors(TransformInterceptor)
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL)
export class SystemApplicationsController extends ApplicationSetupController {}
