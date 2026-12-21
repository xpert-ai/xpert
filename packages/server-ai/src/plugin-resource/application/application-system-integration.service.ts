import { BadRequestException, Injectable } from '@nestjs/common'
import type {
    IPluginApplicationInstallation,
    PluginApplicationDocumentTransformerSelection as Transformer,
    PluginApplicationSystemIntegrationOption as Option,
    PluginApplicationSystemIntegrationRequirement as Requirement,
    PluginApplicationSystemIntegrationSelection as Selection,
    PluginMarketplaceAppSystemIntegrationConfig as Config
} from '@xpert-ai/contracts'
import { DocumentTransformerRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { IntegrationService } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { In } from 'typeorm'
import { KnowledgeParserSettingsService } from '../../knowledgebase/parser/parser-settings.service'

type Installation = Pick<IPluginApplicationInstallation, 'resourceRefs'>
type ErrorCode = 'system_integration_required' | 'system_integration_unavailable'
const prefix = 'system-integration:'

export function systemIntegrationError(key: string, code: ErrorCode) {
    return new BadRequestException({
        code,
        key,
        message: t('server-ai:Error.ApplicationSystemIntegrationRequired', { integrationKey: key })
    })
}

function matches(option: Option, selection: Selection) {
    return option.kind === 'integration'
        ? selection.kind === 'integration' && option.integrationId === selection.integrationId
        : selection.kind === 'document-transformer' &&
              option.transformerType === selection.transformerType &&
              option.transformerIntegration === selection.transformerIntegration
}

function saved(key: string, installation?: Installation | null): Selection | undefined {
    const refs = installation?.resourceRefs
    const base = prefix + key
    const integrationId = refs?.[base]
    if (integrationId) return { kind: 'integration', integrationId }
    const transformerType = refs?.[base + ':transformer']
    const transformerIntegration = refs?.[base + ':integration']
    if (transformerType && transformerIntegration)
        return { kind: 'document-transformer', transformerType, transformerIntegration }
}

function missingCode(key: string, installation?: Installation | null): ErrorCode {
    const base = prefix + key
    const refs = installation?.resourceRefs
    return refs?.[base] || refs?.[base + ':transformer'] || refs?.[base + ':integration']
        ? 'system_integration_unavailable'
        : 'system_integration_required'
}

export function selectSystemIntegrations(
    requirements: Requirement[] = [],
    input: Record<string, Selection> = {},
    installation?: Installation | null
) {
    const refs: Record<string, string> = {}
    for (const key of Object.keys(input))
        if (!requirements.some((item) => item.key === key))
            throw systemIntegrationError(key, 'system_integration_unavailable')
    for (const { key, kind, options, selected, optional } of requirements) {
        const selection = Object.prototype.hasOwnProperty.call(input, key) ? input[key] : selected
        if (!selection) {
            if (optional) continue
            throw systemIntegrationError(key, missingCode(key, installation))
        }
        if (kind !== selection.kind || !options.some((option) => matches(option, selection)))
            throw systemIntegrationError(key, 'system_integration_unavailable')
        const base = prefix + key
        if (selection.kind === 'integration') refs[base] = selection.integrationId
        else {
            refs[base + ':transformer'] = selection.transformerType
            refs[base + ':integration'] = selection.transformerIntegration
        }
    }
    return refs
}

/** Replace only this managed namespace, retaining all other installation receipts. */
export function withSystemIntegrations(installation: Installation, bindings: Record<string, string>) {
    return {
        ...Object.fromEntries(
            Object.entries(installation.resourceRefs ?? {}).filter(([key]) => !key.startsWith(prefix))
        ),
        ...bindings
    }
}

@Injectable()
export class ApplicationSystemIntegrationService {
    constructor(
        private readonly transformers: DocumentTransformerRegistry,
        private readonly integrations: IntegrationService,
        private readonly parsers: KnowledgeParserSettingsService
    ) {}

    private processors(fileTypes: string[], imageText?: boolean) {
        return this.transformers.list().flatMap(({ meta, permissions }) => {
            const provider = permissions?.find((item) => item.type === 'integration')?.service
            return provider &&
                (!imageText || meta.providesImageText === true) &&
                fileTypes.length &&
                fileTypes.every((type) => meta.supportedFileTypes?.includes(type))
                ? [{ transformerType: meta.name, provider }]
                : []
        })
    }

    private async canBind(id: string, provider: string) {
        const scope = RequestContext.getScope()
        if (!id || !scope.tenantId || !scope.organizationId) return false
        const integration = await this.integrations.readForUsage(id, 'bind', scope, {
            select: { id: true, provider: true }
        })
        return integration?.provider === provider
    }

    private async validParser(selection: Transformer, types: string[]) {
        try {
            for (const type of types) await this.parsers.validateSelection(type, selection)
            return true
        } catch (error) {
            if (error instanceof BadRequestException) return false
            throw error
        }
    }

    preflight(configs: Config[], installation?: Installation | null) {
        return this.requirements(configs, installation)
    }

    private async requirements(
        configs: Config[],
        installation?: Installation | null,
        boundIds?: string[]
    ): Promise<Requirement[]> {
        if (!configs.length) return []
        const { items } = await this.integrations.findAllInOrganizationOrTenant({
            ...(boundIds ? { where: { id: In(boundIds) } } : {}),
            select: { id: true, name: true, provider: true, features: true },
            order: { name: 'ASC' }
        })
        const result: Requirement[] = []
        const grants = new Map<string, boolean>()
        const eligible = async (id: string, provider: string) => {
            if (!grants.has(id)) grants.set(id, await this.canBind(id, provider))
            return grants.get(id)
        }
        for (const config of configs) {
            const { key, kind, label, description } = config
            const options: Option[] = []
            const selection = saved(key, installation)
            if (config.kind === 'integration') {
                const providers = typeof config.provider === 'string' ? [config.provider] : config.provider
                for (const item of items) {
                    if (
                        (providers && !providers.includes(item.provider)) ||
                        config.features?.some((feature) => !item.features?.includes(feature)) ||
                        !(await eligible(item.id, item.provider))
                    )
                        continue
                    options.push({
                        kind: 'integration',
                        integrationId: item.id,
                        name: item.name,
                        provider: item.provider
                    })
                }
            } else {
                const types = config.fileTypes ?? ['pdf']
                for (const { transformerType, provider } of this.processors(types, config.providesImageText)) {
                    for (const item of items) {
                        if (item.provider !== provider || !(await eligible(item.id, provider))) continue
                        const pair = { transformerType, transformerIntegration: item.id }
                        if (
                            boundIds &&
                            (selection?.kind !== 'document-transformer' ||
                                selection.transformerType !== transformerType ||
                                selection.transformerIntegration !== item.id)
                        )
                            continue
                        if (await this.validParser(pair, types))
                            options.push({ kind: 'document-transformer', ...pair, name: item.name, provider })
                    }
                }
            }
            result.push({
                key,
                kind,
                label,
                description,
                optional: config.optional === true,
                options,
                ...(selection && options.some((option) => matches(option, selection)) ? { selected: selection } : {})
            })
        }
        return result
    }

    async health(configs: Config[], installation: Installation) {
        const required = configs.filter((config) => !config.optional)
        const ids: string[] = []
        for (const config of required) {
            const selected = saved(config.key, installation)
            if (!selected) return { key: config.key, code: missingCode(config.key, installation) }
            ids.push(selected.kind === 'integration' ? selected.integrationId : selected.transformerIntegration)
        }
        const requirements = await this.requirements(required, installation, ids)
        const missing = requirements.find((item) => !item.selected)
        if (missing) return { key: missing.key, code: 'system_integration_unavailable' as const }
    }
}
