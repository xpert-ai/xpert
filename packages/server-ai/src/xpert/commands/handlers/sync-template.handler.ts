import {
    LanguagesEnum,
    TXpertTemplateSyncResult,
    type IXpert,
    type TXpertTeamConnection,
    type TXpertTeamNode
} from '@xpert-ai/contracts'
import { BadRequestException } from '@nestjs/common'
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { yaml } from '@xpert-ai/server-common'
import { t } from 'i18next'
import { normalizePluginName } from '@xpert-ai/server-core'
import { XpertTemplateService } from '../../../xpert-template/xpert-template.service'
import { parseCapabilityTemplateId } from '../../../xpert-template/capabilities/template-capability-reference'
import { XpertDraftDslDTO } from '../../dto'
import { createXpertTemplateSource, resolveXpertTemplateSource } from '../../shared/template/index'
import { XpertService } from '../../xpert.service'
import { XpertImportCommand } from '../import.command'
import { XpertSyncTemplateCommand } from '../sync-template.command'
import { InspectTemplateReadinessCommand } from '../../../plugin-resource/template-installation/template-readiness.command'
import { PluginTemplateSyncDependenciesCommand } from '../../../plugin-resource/commands/sync-template-dependencies.command'
import { RequestContext } from '@xpert-ai/plugin-sdk'

@CommandHandler(XpertSyncTemplateCommand)
export class XpertSyncTemplateHandler implements ICommandHandler<XpertSyncTemplateCommand> {
    constructor(
        private readonly xpertService: XpertService,
        private readonly xpertTemplateService: XpertTemplateService,
        private readonly commandBus: CommandBus
    ) {}

    async execute(command: XpertSyncTemplateCommand): Promise<TXpertTemplateSyncResult> {
        await this.xpertService.assertCanAuthorById(command.xpertId)
        const xpert = await this.xpertService.findOne(command.xpertId)
        const currentSource = resolveXpertTemplateSource(xpert)
        if (!currentSource) {
            throw new BadRequestException('This Xpert is not linked to a source template.')
        }

        const language =
            command.language ?? (RequestContext.getLanguageCode() as LanguagesEnum | undefined) ?? LanguagesEnum.English
        const templateId = resolveTemplateLookupId(currentSource)
        let template
        try {
            template = currentSource.locale
                ? await this.xpertTemplateService.getTemplateDetail(templateId, language, {
                      locale: currentSource.locale
                  })
                : await this.xpertTemplateService.getTemplateDetail(templateId, language)
        } catch {
            throw new BadRequestException(
                `Source template '${templateId}' is not available. Refresh or reinstall its plugin first.`
            )
        }

        if (typeof template.export_data !== 'string' || !template.export_data.trim()) {
            throw new BadRequestException(`Source template '${currentSource.templateId}' has no DSL content.`)
        }
        const parsed = yaml.parse(template.export_data) as XpertDraftDslDTO
        if (!parsed?.team) {
            throw new BadRequestException(`Source template '${currentSource.templateId}' has no Xpert team definition.`)
        }

        // Explicit template updates refresh the draft's dependency pins from the same
        // authorized readiness resolution used by installation. Runtime still validates
        // the published pins until the user publishes this draft.
        const readiness = await this.commandBus.execute(
            new InspectTemplateReadinessCommand(template, xpert.workspaceId, xpert)
        )
        if (!readiness.canInstall) {
            throw new BadRequestException(t('server-ai:Error.TemplateRequirementsUnmet'))
        }

        // The template owns portable graph content; the instance keeps its name and organization-local bindings.
        parsed.team.name = xpert.name
        preserveInstalledExternalXpertBindings(parsed, xpert)
        const templateSource = createXpertTemplateSource(template, currentSource)
        await this.commandBus.execute(
            new XpertImportCommand(parsed, {
                targetXpertId: xpert.id,
                normalizeCopilotModels: true,
                preserveInstanceBindings: true,
                language,
                templateId: currentSource.templateId,
                sourceTemplateId: template.id,
                templateSource,
                dependencyLocks: readiness.dependencies
            })
        )
        // Portable definitions install their pinned dependencies in XpertImportCommand.
        // Only legacy templates need the Native Plugin resource synchronization path.
        if (!parsed.template && hasRuntimeDependencies(template.dependencies)) {
            await this.commandBus.execute(
                new PluginTemplateSyncDependenciesCommand(xpert.id, template.pluginName, template.dependencies)
            )
        }

        return {
            xpertId: xpert.id,
            templateSource,
            templateTitle: template.title?.trim() || template.name?.trim() || template.id,
            ...(template.releaseNotes ? { releaseNotes: template.releaseNotes } : {})
        }
    }
}

/**
 * External Xpert bindings point at organization-installed Assistant ids, so
 * they are instance configuration rather than portable template content.
 * Keep those nodes and edges while the template replaces the rest of the
 * graph. A draft, when present, is authoritative over the last publication so
 * an intentional unpublished removal is not resurrected.
 */
function preserveInstalledExternalXpertBindings(parsed: XpertDraftDslDTO, xpert: IXpert): void {
    const installedGraph = xpert.draft ?? xpert.graph
    if (!installedGraph?.nodes?.length) {
        return
    }

    const installedExternalNodes = installedGraph.nodes.filter(
        (node): node is TXpertTeamNode<'xpert'> => node.type === 'xpert'
    )
    if (!installedExternalNodes.length) {
        return
    }

    const externalNodeKeys = new Set(installedExternalNodes.map((node) => node.key))
    const installedExternalConnections = (installedGraph.connections ?? []).filter(
        (connection): connection is TXpertTeamConnection =>
            connection.type === 'xpert' && externalNodeKeys.has(connection.to)
    )
    const parsedNodeKeys = new Set((parsed.nodes ?? []).map((node) => node.key))
    parsed.nodes = [
        ...(parsed.nodes ?? []),
        ...installedExternalNodes
            .filter((node) => !parsedNodeKeys.has(node.key))
            .map((node) => ({ ...node, position: { ...node.position } }))
    ]

    const parsedExternalConnections = new Map(
        (parsed.connections ?? [])
            .filter((connection) => connection.type === 'xpert')
            .map((connection) => [externalConnectionIdentity(connection), connection])
    )
    for (const connection of installedExternalConnections) {
        const identity = externalConnectionIdentity(connection)
        const templateConnection = parsedExternalConnections.get(identity)
        if (templateConnection) {
            templateConnection.required = connection.required
            templateConnection.readonly = connection.readonly
        } else {
            parsed.connections = [...(parsed.connections ?? []), { ...connection }]
        }
    }
}

/** Produces an endpoint identity independent of UI-generated connection keys. */
function externalConnectionIdentity(connection: TXpertTeamConnection): string {
    return `${connection.type}:${connection.from}:${connection.to}`
}

/** Detects declarative runtime dependencies without coupling to one schema version. */
function hasRuntimeDependencies(dependencies: unknown): boolean {
    if (!dependencies || typeof dependencies !== 'object') {
        return false
    }
    return ['skills', 'mcpServers', 'hooks', 'apps'].some((key) => {
        const value = Reflect.get(dependencies, key)
        return Array.isArray(value) && value.length > 0
    })
}

function resolveTemplateLookupId(source: { templateId: string; templateKey?: string; pluginName?: string }) {
    if (parseCapabilityTemplateId(source.templateId) || source.templateId.includes(':')) {
        return source.templateId
    }

    const pluginName = normalizePluginName(source.pluginName ?? '')
    return pluginName ? `${pluginName}:${source.templateKey || source.templateId}` : source.templateId
}
