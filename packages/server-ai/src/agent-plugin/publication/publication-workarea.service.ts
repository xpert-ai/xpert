import { ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { RequestContext, type ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { getConfig } from '@xpert-ai/server-config'
import { agentPluginFilePathSchema } from '@xpert-ai/contracts'
import { XpertWorkAreaResolver } from '../../shared/volume/work-area'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { AssertProjectAssistantAccessCommand } from '../../xpert-project/commands/assert-project-assistant-access.command'
import { captureWorkareaPackage } from './workarea-snapshot'
import { publicationError } from './publication-error'
import { createPublicationStaging } from './publication-staging'

export interface PipelineAuthoringScope {
    context: ProjectPipelineContext
    xpertId: string
}

@Injectable()
export class PipelinePublicationWorkarea {
    constructor(
        private readonly areas: XpertWorkAreaResolver,
        private readonly access: ProjectAccessRuntimeService,
        private readonly commands: CommandBus
    ) {}

    async authorize(scope: PipelineAuthoringScope) {
        const { context, xpertId } = scope
        if (!context.projectId) throw publicationError('PIPELINE_PROJECT_CONTEXT_REQUIRED')
        if (
            !context.actor.tenantId ||
            !context.actor.userId ||
            !xpertId ||
            context.actor.userId !== RequestContext.currentUserId() ||
            context.actor.tenantId !== RequestContext.currentTenantId() ||
            (context.actor.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null)
        )
            throw new ForbiddenException(t('server-ai:Error.AgentResourceScopeMismatch'))
        const project = await this.access.assertManage(context)
        await this.commands.execute(new AssertProjectAssistantAccessCommand(context.projectId, xpertId, 'manage'))
        return {
            projectId: context.projectId,
            applicationKey: project.applicationKey ?? null,
            projectTypeKey: project.projectTypeKey ?? null
        }
    }

    async capture(scope: PipelineAuthoringScope, directory: string, expectedDigest?: string) {
        agentPluginFilePathSchema.parse(directory)
        await this.authorize(scope)
        const { context, xpertId } = scope
        const area = await this.areas.resolve(
            {
                ...context.actor,
                projectId: context.projectId,
                xpertId
            },
            { createDirectories: false }
        )
        const base = join(getConfig().assetOptions.dataPath, 'agent-plugin-publication-staging')
        const root = await createPublicationStaging(base)
        try {
            const source = [area.defaultPath.relativePath, directory].filter(Boolean).join('/')
            const snapshot = await captureWorkareaPackage(area.volume, source, root)
            const rechecked = await captureWorkareaPackage(area.volume, source)
            if (snapshot.digest !== rechecked.digest) throw publicationError('PUBLICATION_SOURCE_CHANGED')
            if (expectedDigest && snapshot.digest !== expectedDigest)
                throw publicationError('PUBLICATION_DIGEST_CHANGED')
            await this.authorize(scope)
            return { root, ...snapshot, dispose: () => rm(root, { recursive: true, force: true }) }
        } catch (error) {
            await rm(root, { recursive: true, force: true })
            throw error
        }
    }
}
