import { InteractiveProjectAuthGuard } from './interactive-project-auth.guard'
import {
    BadRequestException,
    Body,
    Controller,
    ForbiddenException,
    Get,
    HttpCode,
    Param,
    Post,
    Query,
    UseGuards
} from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { z } from 'zod/v3'
import { t } from 'i18next'
import {
    AIPermissionsEnum,
    SecretTokenBindingType,
    UserType,
    projectSetupNewPreviewInputSchema,
    projectSetupPreviewInputSchema,
    projectSetupCreateInputSchema,
    projectSetupApplyInputSchema,
    type ProjectSetupNewPreviewInput,
    type ProjectSetupPreviewInput,
    type ProjectSetupCreateInput,
    type ProjectSetupApplyInput
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    AllowClientSecretBindings,
    Public,
    ResolveExecutionIdentityCommand,
    runWithExecutionIdentity,
    ZodValidationPipe
} from '@xpert-ai/server-core'
import { XpertProjectFeatureGuard, XpertProjectPermissionGuard } from '../../xpert-project/guards'
import { XpertProjectTypeService } from '../../xpert-project/services/project-type.service'
import { ProjectPipelineSetupService } from '../../xpert-project/pipeline/setup/project-setup.service'
import { ProjectPipelineCatalogService } from '../../xpert-project/pipeline/configuration/pipeline-catalog.service'
import { pipelineCatalogQuery } from '../../xpert-project/pipeline/configuration/pipeline-bindings.service'
import { setupActor } from '../../xpert-project/pipeline/setup/setup-preview.service'

const invalid = () => new BadRequestException(t('server-ai:Error.ProjectPipelineConfigurationInvalid'))
const uuid = new ZodValidationPipe(z.string().uuid(), invalid)
const { XPERT_PROJECT_CREATE, XPERT_PROJECT_MANAGE, XPERT_PROJECT_VIEW } = AIPermissionsEnum

/** Only interactive project setup is forwarded. The Project module retains its normal human authorization boundary. */
@Public()
@AllowClientSecretBindings(SecretTokenBindingType.USER_XPERT)
@UseGuards(InteractiveProjectAuthGuard)
@Controller('projects')
export class ProjectSetupRuntimeController {
    constructor(
        private readonly commands: CommandBus,
        private readonly feature: XpertProjectFeatureGuard,
        private readonly permissions: XpertProjectPermissionGuard,
        private readonly types: XpertProjectTypeService,
        private readonly setup: ProjectPipelineSetupService,
        private readonly catalog: ProjectPipelineCatalogService
    ) {}

    private async forward<T>(
        permission: AIPermissionsEnum,
        entryId: string | undefined,
        projectId: string | undefined,
        work: (assistantId?: string) => Promise<T>
    ) {
        const principal = RequestContext.currentApiPrincipal()
        const authorize = async (assistantId?: string) => {
            setupActor()
            await this.feature.canActivate()
            await this.permissions.assertPermission(permission, projectId)
            return work(assistantId)
        }
        if (!principal) return authorize(entryId)
        const { resourceScope, grantSource, tenantId, id: userId, requestedOrganizationId: organizationId } = principal
        if (
            principal.principalType !== 'client_secret' ||
            principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
            principal.type !== UserType.USER ||
            !userId ||
            userId !== RequestContext.currentUserId() ||
            !tenantId ||
            tenantId !== RequestContext.currentTenantId() ||
            !organizationId ||
            organizationId !== RequestContext.getOrganizationId() ||
            resourceScope?.kind !== 'assistant' ||
            !resourceScope.xpertId ||
            (entryId !== undefined && entryId !== resourceScope.xpertId) ||
            grantSource?.kind === 'conversation' ||
            (grantSource?.kind === 'project' && grantSource.projectId !== projectId)
        )
            throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))

        // The guard rechecks the live grant. Resolve fresh user permissions only for this bounded command,
        // so the project service can check all installed role Assistants under the user's own visibility.
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({ kind: 'user', tenantId, organizationId, userId })
        )
        return runWithExecutionIdentity(identity, () => authorize(resourceScope.xpertId))
    }

    @Get('types')
    listTypes(@Query('xpertId', new ZodValidationPipe(z.string().uuid().optional(), invalid)) id?: string) {
        return this.forward(XPERT_PROJECT_VIEW, id, undefined, (entry) => this.types.list(entry))
    }

    @Post('pipeline-setup/preview')
    @HttpCode(200)
    preview(
        @Body(new ZodValidationPipe(projectSetupNewPreviewInputSchema, invalid)) input: ProjectSetupNewPreviewInput
    ) {
        return this.forward(XPERT_PROJECT_CREATE, input.entryXpertId, undefined, () => this.setup.preview(input))
    }

    @Post('pipeline-setup/create')
    create(@Body(new ZodValidationPipe(projectSetupCreateInputSchema, invalid)) input: ProjectSetupCreateInput) {
        return this.forward(XPERT_PROJECT_CREATE, input.entryXpertId, undefined, () => this.setup.create(input))
    }

    @Post(':id/pipeline-setup/preview')
    @HttpCode(200)
    existing(
        @Param('id', uuid) id: string,
        @Body(new ZodValidationPipe(projectSetupPreviewInputSchema, invalid)) input: ProjectSetupPreviewInput
    ) {
        return this.forward(XPERT_PROJECT_MANAGE, input.entryXpertId, id, (entryXpertId) =>
            this.setup.preview({ ...input, entryXpertId }, id)
        )
    }

    @Post(':id/pipeline-setup/apply')
    @HttpCode(200)
    apply(
        @Param('id', uuid) id: string,
        @Body(new ZodValidationPipe(projectSetupApplyInputSchema, invalid)) input: ProjectSetupApplyInput
    ) {
        return this.forward(XPERT_PROJECT_MANAGE, input.entryXpertId, id, () => this.setup.apply(id, input))
    }

    @Get(':id/pipelines/configurations/:bindingId')
    binding(
        @Param('id', uuid) id: string,
        @Param('bindingId', uuid) bindingId: string,
        @Query(new ZodValidationPipe(pipelineCatalogQuery, invalid)) input: z.output<typeof pipelineCatalogQuery>
    ) {
        return this.forward(XPERT_PROJECT_MANAGE, undefined, id, () =>
            this.catalog.binding({ projectId: id, actor: setupActor() }, bindingId, input)
        )
    }
}
