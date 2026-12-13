import { usesRuntimePresentation } from './runtime-presentation'
import {
    Body,
    Controller,
    Get,
    HttpException,
    Param,
    Post,
    Query,
    Req,
    Res,
    UseGuards,
    UseInterceptors
} from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { TSandboxManagedServiceStartInput, ISandboxManagedService } from '@xpert-ai/contracts'
import { ApiKeyOrClientSecretAuthGuard, Public, TransformInterceptor } from '@xpert-ai/server-core'
import { Request, Response } from 'express'
import { SandboxManagedServiceService } from '../sandbox/sandbox-managed-service.service'
import { SandboxManagedServiceError } from '../sandbox/sandbox-managed-service.error'
import { SandboxPreviewSessionService } from '../sandbox/sandbox-preview-session.service'
import { SuperAdminOrganizationScopeService } from '../shared/super-admin-organization-scope.service'
import { RequireSandboxAction, SandboxRuntimeGuard } from './sandbox-runtime.guard'

/** ChatKit uses the AI API; platform sandbox routes keep their existing login guards. */
@ApiTags('AI/Sandbox')
@ApiBearerAuth()
@Public()
@UseGuards(ApiKeyOrClientSecretAuthGuard, SandboxRuntimeGuard)
@UseInterceptors(TransformInterceptor)
@Controller('sandbox/threads/:threadId/services')
export class SandboxRuntimeController {
    constructor(
        private readonly services: SandboxManagedServiceService,
        private readonly previews: SandboxPreviewSessionService,
        private readonly organizationScope: SuperAdminOrganizationScopeService
    ) {}

    @Get()
    @RequireSandboxAction('sandbox.service.read')
    async list(@Param('threadId') threadId: string, @Query('organizationId') organizationId?: string) {
        return (await this.run(organizationId, () => this.services.listByThreadId(threadId))).map(publicService)
    }

    @Get(':serviceId')
    @RequireSandboxAction('sandbox.service.read')
    async get(
        @Param('threadId') threadId: string,
        @Param('serviceId') serviceId: string,
        @Query('organizationId') organizationId?: string
    ) {
        return publicService(await this.run(organizationId, () => this.services.getByThreadId(threadId, serviceId)))
    }

    @Post('start')
    @RequireSandboxAction('sandbox.service.start')
    start(
        @Param('threadId') threadId: string,
        @Body() input: TSandboxManagedServiceStartInput,
        @Query('organizationId') organizationId?: string
    ) {
        return this.run(organizationId, () => this.services.startByThreadId(threadId, input))
    }

    @Get(':serviceId/logs')
    @RequireSandboxAction('sandbox.service.logs.read')
    logs(
        @Param('threadId') threadId: string,
        @Param('serviceId') serviceId: string,
        @Query('tail') tail?: string,
        @Query('organizationId') organizationId?: string
    ) {
        return this.run(organizationId, () =>
            this.services.getLogsByThreadId(threadId, serviceId, tail ? Number.parseInt(tail, 10) : undefined)
        )
    }

    @Post(':serviceId/stop')
    @RequireSandboxAction('sandbox.service.stop')
    stop(
        @Param('threadId') threadId: string,
        @Param('serviceId') serviceId: string,
        @Query('organizationId') organizationId?: string
    ) {
        return this.run(organizationId, () => this.services.stopByThreadId(threadId, serviceId))
    }

    @Post(':serviceId/restart')
    @RequireSandboxAction('sandbox.service.restart')
    restart(
        @Param('threadId') threadId: string,
        @Param('serviceId') serviceId: string,
        @Query('organizationId') organizationId?: string
    ) {
        return this.run(organizationId, () => this.services.restartByThreadId(threadId, serviceId))
    }

    @Post(':serviceId/preview-session')
    @RequireSandboxAction('sandbox.service.read')
    async previewSession(
        @Param('threadId') threadId: string,
        @Param('serviceId') serviceId: string,
        @Req() request: Request,
        @Res({ passthrough: true }) response: Response,
        @Query('organizationId') organizationId?: string
    ) {
        const service = await this.run(organizationId, () => this.services.getByThreadId(threadId, serviceId))
        const session = this.previews.createSession(service, {
            secure: request.secure || request.headers['x-forwarded-proto'] === 'https'
        })
        // Preview content continues to use the existing cookie-protected proxy.
        response.cookie(session.cookie.name, session.cookie.value, session.cookie.options)
        return { expiresAt: session.expiresAt, previewUrl: session.previewUrl }
    }

    private async run<T>(organizationId: string | undefined, action: () => Promise<T>): Promise<T> {
        try {
            return await this.organizationScope.run(organizationId, action)
        } catch (error) {
            if (error instanceof SandboxManagedServiceError) {
                throw new HttpException({ code: error.code, message: error.message }, error.statusCode)
            }
            throw error
        }
    }
}

function publicService(service: ISandboxManagedService) {
    return usesRuntimePresentation()
        ? {
              id: service.id,
              conversationId: service.conversationId,
              name: service.name,
              status: service.status,
              actualPort: service.actualPort,
              previewPath: service.previewPath,
              previewUrl: service.previewUrl,
              transportMode: service.transportMode,
              startedAt: service.startedAt,
              stoppedAt: service.stoppedAt
          }
        : service
}
