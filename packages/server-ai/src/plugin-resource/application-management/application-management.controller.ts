import { Body, Controller, Get, Post, Query, UseInterceptors } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Permissions, TransformInterceptor, ZodValidationPipe } from '@xpert-ai/server-core'
import { invalidApplicationInitializeRequest } from '../application-toolsets/application-initialize.schema'
import { ApplicationManagementService } from './application-management.service'
import {
    managementScopeSchema,
    managementOwnerSchema,
    managementTargetSchema,
    confirmResetSchema,
    type ManagementScope,
    type ManagementTarget,
    type ConfirmReset
} from './application-management.schema'

@ApiTags('PluginApplications')
@ApiBearerAuth()
@UseInterceptors(TransformInterceptor)
@Controller('plugin-applications')
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL)
export class ApplicationManagementController {
    constructor(private readonly management: ApplicationManagementService) {}

    @Get('management')
    list(
        @Query(new ZodValidationPipe(managementScopeSchema, invalidApplicationInitializeRequest))
        query: {
            installationScope: ManagementScope
        }
    ) {
        return this.management.list(query.installationScope)
    }

    @Get('management/detail')
    detail(
        @Query(new ZodValidationPipe(managementTargetSchema, invalidApplicationInitializeRequest))
        query: ManagementTarget
    ) {
        return this.management.detail(query)
    }

    @Get('management/owner')
    owner(
        @Query(new ZodValidationPipe(managementOwnerSchema, invalidApplicationInitializeRequest))
        query: {
            workspaceId: string
        }
    ) {
        return this.management.owner(query.workspaceId)
    }

    @Post('reset-preview')
    preview(
        @Body(new ZodValidationPipe(managementTargetSchema, invalidApplicationInitializeRequest))
        target: ManagementTarget
    ) {
        return this.management.preview(target)
    }

    @Post('reset')
    reset(@Body(new ZodValidationPipe(confirmResetSchema, invalidApplicationInitializeRequest)) input: ConfirmReset) {
        return this.management.reset(input)
    }
}
