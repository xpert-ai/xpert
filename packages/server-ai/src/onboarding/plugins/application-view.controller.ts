import { Body, Controller, Get, Header, Injectable, Param, Post } from '@nestjs/common'
import { AIPermissionsEnum, type XpertViewHostContext, type XpertViewSlot } from '@xpert-ai/contracts'
import {
    Permissions,
    ViewExtensionService,
    ViewHostDefinition,
    type ViewHostDefinitionContract,
    ZodValidationPipe,
    UUIDValidationPipe
} from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'
import { invalidApplicationInitializeRequest } from '../../plugin-resource/application-toolsets/application-initialize.schema'
import { OrganizationOnboardingScopeService } from '../organization/organization-onboarding-scope.service'
import { applicationSlot, publicKey, viewMode, viewRequest } from './application-view.schema'
import { EXPERT_CATALOG_SLOT } from '../../xpert-marketplace/xpert-marketplace-view.provider'
import { ALL_CATALOG_SLOT } from '../../xpert-marketplace/all-catalog-view.provider'
import { CONNECTOR_CATALOG_SLOT } from '../../xpert-marketplace/connector-catalog-view.provider'
import { SKILL_CATALOG_SLOT } from '../../xpert-marketplace/skill-catalog-view.provider'
import { TEMPLATE_CATALOG_SLOT } from '../../xpert-marketplace/template-catalog-view.provider'

@Injectable()
@ViewHostDefinition('organization')
export class OrganizationViewHost implements ViewHostDefinitionContract {
    readonly hostType = 'organization'
    readonly slots: XpertViewSlot[] = [
        { key: applicationSlot, mode: 'sections' },
        { key: EXPERT_CATALOG_SLOT, mode: 'sections' },
        { key: ALL_CATALOG_SLOT, mode: 'sections' },
        { key: CONNECTOR_CATALOG_SLOT, mode: 'sections' },
        { key: SKILL_CATALOG_SLOT, mode: 'sections' },
        { key: TEMPLATE_CATALOG_SLOT, mode: 'sections' }
    ]
    constructor(private readonly scope: OrganizationOnboardingScopeService) {}
    resolve(id: string) {
        return id && id === RequestContext.getOrganizationId() ? {} : null
    }
    async canRead(context: XpertViewHostContext) {
        const scope = await this.scope.context(false)
        return (
            context.hostId === scope.organizationId &&
            context.organizationId === scope.organizationId &&
            context.tenantId === scope.tenantId &&
            context.userId === scope.userId
        )
    }
}

// Organization setup can precede the first chat. Never accept a caller-supplied provider, slot or host type here.
@Controller('organization/application-views/:id/:mode')
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL, AIPermissionsEnum.CHAT_VIEW)
export class ApplicationViewController {
    constructor(private readonly views: ViewExtensionService) {}

    @Get('manifest')
    manifest(
        @Param('id', UUIDValidationPipe) id: string,
        @Param('mode', new ZodValidationPipe(viewMode, invalidApplicationInitializeRequest))
        mode: z.output<typeof viewMode>
    ) {
        return this.views.getViewManifest('organization', id, publicKey(mode))
    }

    @Get('entry')
    @Header('Cache-Control', 'private, no-store')
    async entry(
        @Param('id', UUIDValidationPipe) id: string,
        @Param('mode', new ZodValidationPipe(viewMode, invalidApplicationInitializeRequest))
        mode: z.output<typeof viewMode>
    ) {
        const key = publicKey(mode)
        const entry = await this.views.getRemoteComponentEntry('organization', id, key)
        return { key, html: entry.html }
    }

    @Get('data')
    @Header('Cache-Control', 'private, no-store')
    data(
        @Param('id', UUIDValidationPipe) id: string,
        @Param('mode', new ZodValidationPipe(viewMode, invalidApplicationInitializeRequest))
        mode: z.output<typeof viewMode>
    ) {
        return this.views.getViewData('organization', id, publicKey(mode), {})
    }

    @Post('action')
    action(
        @Param('id', UUIDValidationPipe) id: string,
        @Param('mode', new ZodValidationPipe(viewMode, invalidApplicationInitializeRequest))
        mode: z.output<typeof viewMode>,
        @Body(new ZodValidationPipe(viewRequest, invalidApplicationInitializeRequest))
        body: z.output<typeof viewRequest>
    ) {
        return this.views.executeAction('organization', id, publicKey(mode), body.actionKey, { input: body.input })
    }
}
