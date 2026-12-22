import { Body, Controller, Get, Header, Injectable, Post, UseGuards } from '@nestjs/common'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Permissions, ZodValidationPipe } from '@xpert-ai/server-core'
import { z } from 'zod/v3'
import { invalidApplicationInitializeRequest } from '../../plugin-resource/application-toolsets/application-initialize.schema'
import { SystemApplicationsGuard } from '../system/system-applications-scope.service'
import { ApplicationViewProvider } from './application-view.provider'
import { viewRequest } from './application-view.schema'

/** The HTTP route fixes the authority. A frame cannot select a mode or an onboarding owner. */
@Injectable()
abstract class EmbeddedApplicationView {
    protected abstract readonly mode: 'single' | 'system'
    constructor(protected readonly provider: ApplicationViewProvider) {}

    @Get('manifest')
    manifest() {
        return this.provider.embeddedManifest(this.mode)
    }

    @Get('entry')
    @Header('Cache-Control', 'private, no-store')
    async entry() {
        const { html } = await this.provider.getRemoteComponentEntry()
        return { html }
    }

    @Post('action')
    action(
        @Body(new ZodValidationPipe(viewRequest, invalidApplicationInitializeRequest))
        body: z.output<typeof viewRequest>
    ) {
        return this.provider.embeddedAction(this.mode, body.actionKey, body.input)
    }
}

@Controller('system/setup/apps/view')
@UseGuards(SystemApplicationsGuard)
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL)
export class SystemApplicationViewController extends EmbeddedApplicationView {
    protected readonly mode = 'system'
    @Get('data')
    @Header('Cache-Control', 'private, no-store')
    data() {
        return this.provider.systemDirectory()
    }
}

@Controller('plugin-applications/view')
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL, AIPermissionsEnum.CHAT_VIEW)
export class MarketplaceApplicationViewController extends EmbeddedApplicationView {
    protected readonly mode = 'single'
}
