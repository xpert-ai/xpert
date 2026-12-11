import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type {
    AgentPipelineTemplateReference,
    PipelineTemplateVersion,
    PipelineTemplateProjects
} from '@xpert-ai/contracts'
import { t } from 'i18next'
import { DEFAULT_AGENT_PLUGINS_SOURCE } from '@xpert-ai/contracts'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AgentPluginInstallationsService } from '../installations/agent-plugin-installations.service'
import { importedPluginBinding, installedPluginBindings } from '../catalog/installed-plugin-catalog'
import { requireResourceAdmin } from '../packages/agent-plugin.service'
import { readVerifiedAgentPluginFile, withVerifiedAgentPluginRead } from '../packages/agent-plugin-storage-error'
import { PipelineTemplateProjectsQuery } from '../../xpert-project/queries/index'
import { PipelinePublicationWorkarea } from '../publication/publication-workarea.service'
import { AgentPipelineTemplateResources } from './template-resources.service'
import { copyPortablePackage } from '../packages/portable-package-files'
import { createPublicationStaging } from '../publication/publication-staging'
import { getConfig } from '@xpert-ai/server-config'
import { rm, readdir } from 'node:fs/promises'

@Injectable()
export class PipelineTemplateManagement {
    constructor(
        private readonly installations: AgentPluginInstallationsService,
        private readonly resources: AgentPipelineTemplateResources,
        private readonly workarea: PipelinePublicationWorkarea,
        private readonly queries: QueryBus
    ) {}
    async list(): Promise<PipelineTemplateVersion[]> {
        const authorized = requireResourceAdmin()
        const { scope, packages, bindings } = await this.installations.pipelineTemplateInventory()
        const active = installedPluginBindings(packages, bindings, scope)
        return packages.flatMap((pkg) => {
            const current = active.find(
                (b) =>
                    b.definition.kind === 'agent_plugin' &&
                    packages.some(
                        (p) =>
                            b.definition.kind === 'agent_plugin' &&
                            p.id === b.definition.packageId &&
                            (p.organizationId ?? null) === (pkg.organizationId ?? null) &&
                            p.descriptor.name === pkg.descriptor.name
                    )
            )
            if (!current) return []
            const binding =
                bindings.find((b) => b.definition.kind === 'agent_plugin' && b.definition.packageId === pkg.id) ??
                importedPluginBinding(pkg)
            return (pkg.descriptor.pipelineTemplates ?? []).map((template) => ({
                packageId: pkg.id,
                packageName: pkg.descriptor.name,
                reference: {
                    kind: 'pipeline_template' as const,
                    bindingId: binding.id,
                    version: binding.version,
                    digest: pkg.digest,
                    key: template.declaration.key,
                    contentDigest: template.contentDigest
                },
                declaration: template.declaration,
                files: ['plugin.json', ...template.files],
                source: {
                    kind: pkg.source.kind,
                    platformCatalog: pkg.source.kind === 'git' && pkg.source.url === DEFAULT_AGENT_PLUGINS_SOURCE.url,
                    ...(pkg.source.url ? { url: pkg.source.url } : {}),
                    ...(pkg.source.directory ? { directory: pkg.source.directory } : {})
                },
                enabled: current.enabled && binding.enabled,
                current: current.id === binding.id,
                canManage: (pkg.organizationId ?? null) === authorized.organizationId,
                activeBindingId: current.id,
                createdAt: pkg.createdAt.toISOString()
            }))
        })
    }
    async projects(): Promise<PipelineTemplateProjects> {
        requireResourceAdmin()
        return this.queries.execute(new PipelineTemplateProjectsQuery(this.actor()))
    }
    actor() {
        return {
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId(),
            userId: RequestContext.currentUserId()
        }
    }
    async file(reference: AgentPipelineTemplateReference, path: string) {
        requireResourceAdmin()
        const item = (await this.list()).find(
            (v) =>
                v.reference.bindingId === reference.bindingId &&
                v.reference.version === reference.version &&
                v.reference.key === reference.key &&
                v.reference.digest === reference.digest &&
                v.reference.contentDigest === reference.contentDigest
        )
        if (!item || !item.files.includes(path))
            throw new NotFoundException(t('server-ai:Error.AgentResourceUnavailable'))
        // Management can inspect a disabled source; execution/copy still require enabled resources.
        const { packages } = await this.installations.pipelineTemplateInventory()
        const pkg = packages.find((p) => p.id === item.packageId)!
        const content = await readVerifiedAgentPluginFile(pkg, path)
        if (Buffer.byteLength(content) > 256000)
            throw new BadRequestException(t('server-ai:Error.PipelineResourcePreviewLimit'))
        return { path, content }
    }
    async copy(input: {
        reference: AgentPipelineTemplateReference
        projectId: string
        xpertId: string
        directory: string
    }) {
        requireResourceAdmin()
        const scope = { context: { projectId: input.projectId, actor: this.actor() }, xpertId: input.xpertId }
        await this.workarea.authorize(scope)
        const { pkg } = await this.resources.resolve(input.reference)
        const root = await createPublicationStaging(
            join(getConfig().assetOptions.dataPath, 'agent-plugin-publication-staging')
        )
        try {
            await withVerifiedAgentPluginRead(pkg, async () => copyPortablePackage(pkg.rootPath, root))
            const files: Array<{ path: string; data: Buffer }> = []
            const visit = async (prefix: string) => {
                for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
                    const path = [prefix, entry.name].filter(Boolean).join('/')
                    if (entry.isDirectory()) await visit(path)
                    else files.push({ path, data: await readFile(join(root, path)) })
                }
            }
            await visit('')
            await this.workarea.copy(scope, input.directory, files)
            return { directory: input.directory, reference: input.reference, files: files.map((f) => f.path) }
        } finally {
            await rm(root, { recursive: true, force: true })
        }
    }
}
