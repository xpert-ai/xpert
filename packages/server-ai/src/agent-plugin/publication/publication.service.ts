// Publication and its receipt commit together. Lost responses are reconciled by scoped requestId, never guessed.
import { ForbiddenException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { createHash } from 'node:crypto'
import { v5 as uuid } from 'uuid'
import {
    agentPluginPublicationInputSchema,
    agentPluginPublicationReceiptSchema,
    type AgentPluginPublicationInput,
    type AgentPluginPublicationReceipt
} from '@xpert-ai/contracts'
import { t } from 'i18next'
import { AgentPluginService, requireResourceAdmin } from '../packages/agent-plugin.service'
import { AgentPluginPublication } from '../persistence/agent-plugin-publication.entity'
import { parseAgentPlugin } from '../packages/agent-plugin-parser'
import { AgentPipelineTemplateValidation } from '../pipeline-templates/template-validation.service'
import { lockPackageScope } from '../maintenance/package-storage'
import { currentPackageBinding } from '../maintenance/activate-package'
import { agentPluginScopeWhere } from '../shared/agent-plugin-scope'
import { PipelinePublicationWorkarea, type PipelineAuthoringScope } from './publication-workarea.service'
import { publicationError } from './publication-error'

@Injectable()
export class AgentPluginPublicationService {
    constructor(
        @InjectRepository(AgentPluginPublication) private readonly receipts: Repository<AgentPluginPublication>,
        private readonly workarea: PipelinePublicationWorkarea,
        private readonly validation: AgentPipelineTemplateValidation,
        private readonly plugins: AgentPluginService
    ) {}

    async validate(scope: PipelineAuthoringScope, directory: string) {
        const snapshot = await this.workarea.capture(scope, directory)
        try {
            const pkg = await parseAgentPlugin(snapshot.root)
            return {
                ...(await this.validation.check(scope.context, pkg)),
                digest: snapshot.digest,
                files: snapshot.files
            }
        } finally {
            await snapshot.dispose()
        }
    }

    async status(scope: PipelineAuthoringScope, requestId: string) {
        await this.workarea.authorize(scope)
        const publicationScope = requireResourceAdmin()
        const row = await this.receipts.findOneBy({ ...agentPluginScopeWhere(publicationScope), requestId })
        if (!row) return { requestId, status: 'not_found' as const }
        this.assertOwner(row, scope)
        if (row.status === 'published') return agentPluginPublicationReceiptSchema.parse(row.receipt)
        return {
            requestId,
            status: 'pending' as const,
            digest: row.digest,
            recovery: { action: 'resume_same_request' as const, directory: row.directory, expectedDigest: row.digest }
        }
    }

    async publish(
        scope: PipelineAuthoringScope,
        value: AgentPluginPublicationInput
    ): Promise<AgentPluginPublicationReceipt> {
        const input = agentPluginPublicationInputSchema.parse(value)
        await this.workarea.authorize(scope)
        const publicationScope = requireResourceAdmin()
        const snapshot = await this.workarea.capture(scope, input.directory, input.expectedDigest)
        try {
            const pkg = await parseAgentPlugin(snapshot.root)
            const checked = await this.validation.check(scope.context, pkg)
            if (!checked.valid) throw publicationError('PUBLICATION_VALIDATION_FAILED', checked.issues)
            const requestDigest = createHash('sha256')
                .update(
                    JSON.stringify({
                        directory: input.directory,
                        digest: snapshot.digest,
                        context: scope.context,
                        xpertId: scope.xpertId
                    })
                )
                .digest('hex')
            const id = uuid(
                `agent-plugin-publication:${publicationScope.tenantId}:${publicationScope.organizationId}:${input.requestId}`,
                uuid.URL
            )
            const row = await this.receipts.manager.transaction(async (manager) => {
                await lockPackageScope(manager, publicationScope)
                const repository = manager.getRepository(AgentPluginPublication)
                const previous = await repository.findOneBy({ id, ...agentPluginScopeWhere(publicationScope) })
                if (previous) {
                    this.assertOwner(previous, scope)
                    if (previous.requestDigest !== requestDigest) throw publicationError('PUBLICATION_REQUEST_CONFLICT')
                    return previous
                }
                return repository.save(
                    repository.create({
                        id,
                        ...publicationScope,
                        scopeKey: publicationScope.organizationId ?? '_tenant',
                        requestId: input.requestId,
                        requestDigest,
                        digest: snapshot.digest,
                        userId: scope.context.actor.userId,
                        projectId: scope.context.projectId,
                        xpertId: scope.xpertId,
                        directory: input.directory,
                        status: 'pending',
                        receipt: null
                    })
                )
            })
            if (row.status === 'published') return agentPluginPublicationReceiptSchema.parse(row.receipt)
            await this.workarea.authorize(scope)
            requireResourceAdmin()
            await this.plugins.importStagedDirectory(
                snapshot.root,
                {
                    kind: 'workarea',
                    projectId: scope.context.projectId,
                    xpertId: scope.xpertId,
                    directory: input.directory,
                    requestId: input.requestId
                },
                true,
                this.receipts.manager,
                async (manager, stored) => {
                    const current = await manager
                        .getRepository(AgentPluginPublication)
                        .findOneByOrFail({ id, ...agentPluginScopeWhere(publicationScope) })
                    if (current.requestDigest !== requestDigest || stored.digest !== snapshot.digest)
                        throw publicationError('PUBLICATION_REQUEST_CONFLICT')
                    if (current.status === 'published') return
                    const binding = await currentPackageBinding(manager, publicationScope, stored.descriptor.name)
                    if (
                        !binding?.enabled ||
                        binding.definition.kind !== 'agent_plugin' ||
                        binding.definition.packageId !== stored.id
                    )
                        throw publicationError('PUBLICATION_SOURCE_DISABLED')
                    const reference = { bindingId: binding.id, version: binding.version }
                    const receipt = agentPluginPublicationReceiptSchema.parse({
                        requestId: input.requestId,
                        digest: stored.digest,
                        status: 'published',
                        packageId: stored.id,
                        packageName: stored.descriptor.name,
                        scope: publicationScope,
                        reference,
                        templates: (stored.descriptor.pipelineTemplates ?? []).map((template) => ({
                            ...reference,
                            kind: 'pipeline_template',
                            digest: stored.digest,
                            key: template.declaration.key,
                            contentDigest: template.contentDigest
                        })),
                        components: [
                            ...(stored.descriptor.appConfig
                                ? [{ kind: 'application', key: stored.descriptor.name }]
                                : []),
                            ...(stored.descriptor.pipelineTemplates ?? []).map(({ declaration }) => ({
                                kind: 'pipeline_template',
                                key: declaration.key
                            })),
                            ...(stored.descriptor.projectApps ?? []).map(({ declaration }) => ({
                                kind: 'project_app',
                                key: declaration.key
                            })),
                            ...(stored.descriptor.templates ?? []).map(({ key }) => ({
                                kind: 'assistant_template',
                                key
                            })),
                            ...stored.descriptor.skills.map(({ key }) => ({ kind: 'skill', key })),
                            ...stored.descriptor.servers.map(({ key }) => ({ kind: 'mcp', key })),
                            ...(stored.descriptor.extension?.middlewares ?? []).map(({ key }) => ({
                                kind: 'middleware',
                                key
                            })),
                            ...(stored.descriptor.extension?.projectTypes ?? []).map(({ key }) => ({
                                kind: 'project_type',
                                key
                            })),
                            ...(stored.descriptor.extension?.experts ?? []).map(({ key }) => ({
                                kind: 'external_xpert',
                                key
                            }))
                        ].map((component) => ({ ...component, status: 'published' })),
                        runtimeReadiness: 'not_checked'
                    })
                    await manager
                        .getRepository(AgentPluginPublication)
                        .save({ ...current, status: 'published', receipt })
                }
            )
            const completed = await this.status(scope, input.requestId)
            if (completed.status !== 'published') throw publicationError('PUBLICATION_NOT_CONFIRMED')
            return completed
        } finally {
            await snapshot.dispose()
        }
    }

    private assertOwner(row: AgentPluginPublication, scope: PipelineAuthoringScope) {
        if (
            row.userId !== scope.context.actor.userId ||
            row.projectId !== scope.context.projectId ||
            row.xpertId !== scope.xpertId
        )
            throw new ForbiddenException({
                code: 'PUBLICATION_REQUEST_CONTEXT_CONFLICT',
                outcome: 'not_applied',
                message: t('server-ai:Error.PipelinePublicationRequestContextConflict')
            })
    }
}
