import { BadRequestException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import {
    IKnowledgebase,
    IPluginApplicationInstallation,
    KnowledgeGraphStatus,
    KnowledgebasePermission,
    KnowledgebaseTypeEnum,
    PluginMarketplaceAppConfig
} from '@xpert-ai/contracts'
import { type EntityManager, Repository } from 'typeorm'
import { localized, requireResourceId } from './application-resource-names'
import {
    KnowledgebaseApplicationService,
    type ApplicationParserUpdate
} from '../../knowledgebase/management/knowledgebase-application.service'
import { invalidDocumentTransformer } from '../../shared/application-document-transformers'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { applicationLibraryRefs, applicationParserChanges, hasLibraryKeys } from './application-knowledge-parsers'

type LibraryOptions = {
    workspaceId: string
    shared?: ReadonlyMap<string, string>
    bindings: Record<string, string>
    previous?: Record<string, string> | null
    embeddingModel?: IKnowledgebase['copilotModel']
    visionModel?: IKnowledgebase['visionModel']
    createdIds: string[]
}

@Injectable()
export class ApplicationKnowledgebasesService {
    constructor(
        @InjectRepository(PluginApplicationInstallation)
        private readonly installationRepo: Repository<PluginApplicationInstallation>,
        private readonly resources: KnowledgebaseApplicationService
    ) {}

    async ensure(
        installation: PluginApplicationInstallation,
        config: PluginMarketplaceAppConfig,
        options: LibraryOptions
    ) {
        const { tenantId, organizationId } = installation
        const { workspaceId, shared, bindings, previous, embeddingModel, visionModel, createdIds } = options
        const libraries = config.knowledgebases ?? []
        installation.resourceRefs = applicationLibraryRefs(installation, libraries, shared)
        const parserUpdates: ApplicationParserUpdate[] = []
        const knowledgebaseIds = [...(installation.knowledgebaseIds ?? [])]
        for (const [index, knowledgebaseConfig] of libraries.entries()) {
            const sharedId = shared?.get(knowledgebaseConfig.key)
            const ref = `knowledgebase:${knowledgebaseConfig.key}`
            const resourceId = sharedId ?? installation.resourceRefs[ref]
            let knowledgebase = resourceId
                ? await this.resources.find({
                      id: resourceId,
                      tenantId,
                      organizationId,
                      ...(!sharedId ? { workspaceId } : {})
                  })
                : null
            if (sharedId) {
                if (
                    knowledgebaseConfig.documentTransformers ||
                    !knowledgebase ||
                    !config.resources?.knowledgebases?.imports?.includes(knowledgebaseConfig.key)
                )
                    throw new BadRequestException('application_resource_binding_unavailable')
                installation.resourceRefs = {
                    ...installation.resourceRefs,
                    [`shared:knowledgebase:${knowledgebaseConfig.key}`]: sharedId
                }
            }
            const parserConfig = applicationParserChanges(
                knowledgebaseConfig,
                bindings,
                knowledgebase?.parserConfig,
                previous
            )
            if (knowledgebase && parserConfig)
                parserUpdates.push({
                    id: knowledgebase.id,
                    previous: knowledgebase.parserConfig,
                    next: parserConfig
                })
            if (!knowledgebase) {
                knowledgebase = await this.resources.create(
                    { tenantId, organizationId, workspaceId },
                    installation.id,
                    {
                        name: localized(knowledgebaseConfig.name, 'Application Knowledge'),
                        description: localized(knowledgebaseConfig.description, ''),
                        type: KnowledgebaseTypeEnum.Standard,
                        permission:
                            installation.declaredScope === 'personal' || knowledgebaseConfig.permission === 'private'
                                ? KnowledgebasePermission.Private
                                : KnowledgebasePermission.Organization,
                        ...(parserConfig ? { parserConfig } : {}),
                        applicationTags: knowledgebaseConfig.applicationTags ?? [],
                        ...(embeddingModel ? { copilotModel: embeddingModel } : {}),
                        ...(visionModel ? { visionModel } : {}),
                        graphRag: knowledgebaseConfig.graphRag ?? { enabled: false },
                        ...(!knowledgebaseConfig.graphRag?.enabled
                            ? { graphStatus: KnowledgeGraphStatus.DISABLED }
                            : {})
                    }
                )
                createdIds.push(requireResourceId(knowledgebase.id, 'knowledgebase'))
            }
            installation.resourceRefs = { ...installation.resourceRefs, [ref]: knowledgebase.id }
            /** Retain unvisited IDs while saving progress so interrupted repairs can reuse them. */
            knowledgebaseIds[index] = knowledgebase.id
            installation.knowledgebaseIds = [...knowledgebaseIds]
            await this.installationRepo.save(installation)
        }
        installation.knowledgebaseIds = knowledgebaseIds.slice(0, libraries.length)

        return parserUpdates
    }

    async healthy(installation: IPluginApplicationInstallation, config: PluginMarketplaceAppConfig) {
        const { tenantId, organizationId, workspaceId, knowledgebaseIds = [], resourceRefs: refs = {} } = installation
        const libraries = config.knowledgebases ?? []
        if (invalidDocumentTransformer(config) !== undefined) return false
        if (!libraries.length) return true
        if (!tenantId || !organizationId || !workspaceId || knowledgebaseIds?.length !== libraries.length) return false
        const keyed = hasLibraryKeys(refs)
        const owned = new Set<string>()
        for (const [index, library] of libraries.entries()) {
            const id = knowledgebaseIds[index]
            const recorded = refs?.[`knowledgebase:${library.key}`]
            if (!id || (keyed && recorded !== id)) return false
            if (refs?.[`shared:knowledgebase:${library.key}`] === id) continue
            if (owned.has(id)) return false
            owned.add(id)
        }
        const checks = await Promise.all(
            libraries.map(async (library, index) => {
                const id = knowledgebaseIds[index]
                const shared = refs?.[`shared:knowledgebase:${library.key}`] === id
                const where = { id, tenantId, organizationId, ...(shared ? {} : { workspaceId }) }
                if (!library.documentTransformers) return this.resources.exists(where)
                if (shared || refs?.[`knowledgebase:${library.key}`] !== id) return false
                const row = await this.resources.find(where)
                return !!row && !applicationParserChanges(library, refs, row.parserConfig)
            })
        )
        return checks.every(Boolean)
    }

    /** Validate before taking locks. The installation and any appointments share the commit. */
    async prepareCommit(installation: PluginApplicationInstallation, updates: ApplicationParserUpdate[]) {
        if (!updates.length) return undefined
        const prepared = await this.resources.prepare(updates)
        const { tenantId, organizationId, workspaceId } = installation
        return (manager: EntityManager) =>
            this.resources.commit(manager, { tenantId, organizationId, workspaceId }, prepared)
    }

    async removeCreated(ids: string[]) {
        for (const id of ids) await this.resources.delete(id).catch(() => undefined)
    }
}
