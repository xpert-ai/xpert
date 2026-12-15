import { BadRequestException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { EntityManager, IsNull, Repository } from 'typeorm'
import { t } from 'i18next'
import {
    LanguagesEnum,
    PluginApplicationConnectorRequirement,
    PluginApplicationConnectorStatus,
    PluginTemplateApplicationSummary
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Connector } from '../../connector/connector.entity'
import { ConnectorProviderService } from '../../connector/connector-provider.service'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { applicationTemplateId } from '../application/application-template-id'
import { applicationSuiteAssistants } from '../application-suite/plugin-application-suite'
import {
    applicationConnectorDependencies,
    applicationConnectorRef,
    ApplicationConnectorDependency
} from './connector-requirements'

@Injectable()
export class PluginApplicationConnectorsService {
    constructor(
        private readonly templates: XpertTemplateService,
        private readonly connectorProviders: ConnectorProviderService,
        @InjectRepository(Connector)
        private readonly connectorRepository: Repository<Connector>,
        @InjectRepository(PluginApplicationInstallation)
        private readonly installations: Repository<PluginApplicationInstallation>
    ) {}

    async requirements(application: PluginTemplateApplicationSummary): Promise<ApplicationConnectorDependency[]> {
        const keys = [
            application.assistantTemplateKey,
            ...(application.config.assistantSuite
                ? applicationSuiteAssistants(application.config.assistantSuite).map((role) => role.templateKey)
                : [])
        ]
        const language = (RequestContext.getLanguageCode() || LanguagesEnum.English) as LanguagesEnum
        const templates = await Promise.all(
            [...new Set(keys)].map(async (key) => {
                try {
                    return await this.templates.getTemplateDetail(applicationTemplateId(application, key), language)
                } catch {
                    return { export_data: '' }
                }
            })
        )
        return applicationConnectorDependencies(application, templates)
    }

    async preflight(
        application: PluginTemplateApplicationSummary,
        installation?: PluginApplicationInstallation | null
    ): Promise<PluginApplicationConnectorRequirement[]> {
        const dependencies = await this.requirements(application)
        if (!dependencies.length) return []

        const tenantId = installation?.tenantId ?? RequestContext.currentTenantId()
        const organizationId = installation ? installation.organizationId : RequestContext.getOrganizationId()
        const workspaceId = installation?.workspaceId ?? null

        const workspaceBindings = await this.sharedWorkspaceBindings(installation)

        return Promise.all(
            dependencies.map(async (dependency) => {
                const strategy = tenantId
                    ? await this.connectorProviders.findRuntime(
                          dependency.provider,
                          organizationId ?? undefined,
                          tenantId
                      )
                    : undefined
                const providerAvailable = Boolean(strategy && !strategy.definition.unavailable)
                const refBindingId = installation?.resourceRefs?.[applicationConnectorRef(dependency.key)]
                const binding = workspaceBindings.find(
                    (candidate) => candidate.id === refBindingId && candidate.provider === dependency.provider
                )

                const status: PluginApplicationConnectorStatus =
                    binding?.status === 'active' && !binding.credentialCiphertext
                        ? 'error'
                        : (binding?.status ?? 'not_configured')
                return {
                    key: dependency.key,
                    provider: dependency.provider,
                    label:
                        dependency.label === dependency.provider && strategy?.definition.label
                            ? strategy.definition.label
                            : dependency.label,
                    ...(dependency.description !== undefined ? { description: dependency.description } : {}),
                    optional: dependency.optional,
                    providerAvailable,
                    status,
                    bindingId: binding?.id ?? null,
                    workspaceId,
                    profile: binding?.profile ? { ...binding.profile } : null
                }
            })
        )
    }

    async bind(
        application: PluginTemplateApplicationSummary,
        selection: { key: string; bindingId: string },
        installation: PluginApplicationInstallation,
        manager: EntityManager
    ): Promise<void> {
        const dependency = (await this.requirements(application)).find((item) => item.key === selection.key)
        if (!dependency || !installation.workspaceId) {
            this.invalidSelection()
        }
        const binding = await manager.getRepository(Connector).findOne({
            where: {
                id: selection.bindingId,
                tenantId: installation.tenantId,
                organizationId: installation.organizationId ?? IsNull(),
                scopeType: 'workspace',
                workspaceId: installation.workspaceId,
                provider: dependency.provider,
                authorizationMode: 'shared'
            },
            lock: { mode: 'pessimistic_write' }
        })
        if (!binding) {
            this.invalidSelection()
        }
        const resourceRefs = { ...installation.resourceRefs, [applicationConnectorRef(dependency.key)]: binding.id }
        const result = await manager
            .getRepository(PluginApplicationInstallation)
            .update(
                { id: installation.id, tenantId: installation.tenantId, workspaceId: installation.workspaceId },
                { resourceRefs }
            )
        if (result.affected !== 1) this.invalidSelection()
        installation.resourceRefs = resourceRefs
    }

    async syncManagedReferences(
        application: PluginTemplateApplicationSummary,
        installation: PluginApplicationInstallation
    ): Promise<void> {
        const dependencies = await this.requirements(application)
        if (!dependencies.length) return
        if (!installation.workspaceId) return
        const refs = await this.installations.manager.transaction(async (manager) => {
            const installations = manager.getRepository(PluginApplicationInstallation)
            const current = await installations.findOne({
                where: {
                    id: installation.id,
                    tenantId: installation.tenantId,
                    organizationId: installation.organizationId ?? IsNull(),
                    workspaceId: installation.workspaceId
                },
                lock: { mode: 'pessimistic_write' }
            })
            if (!current) this.invalidSelection()
            const nextRefs = { ...current.resourceRefs }
            // Only initial setup may adopt an unbound configuration. A historical reference is never replaced.
            if (current.status !== 'initializing') return nextRefs
            let changed = false
            for (const { key, provider } of dependencies) {
                const ref = applicationConnectorRef(key)
                if (Object.hasOwn(nextRefs, ref)) continue
                const binding = await manager.getRepository(Connector).findOne({
                    where: {
                        tenantId: current.tenantId,
                        organizationId: current.organizationId ?? IsNull(),
                        scopeType: 'workspace',
                        workspaceId: current.workspaceId,
                        authorizationMode: 'shared',
                        provider
                    },
                    lock: { mode: 'pessimistic_write' }
                })
                if (binding?.status !== 'active' || !binding.credentialCiphertext) continue
                nextRefs[ref] = binding.id
                changed = true
            }
            if (changed) {
                const result = await installations.update(
                    { id: current.id, tenantId: current.tenantId },
                    { resourceRefs: nextRefs }
                )
                if (result.affected !== 1) this.invalidSelection()
            }
            return nextRefs
        })
        installation.resourceRefs = refs
    }

    private async sharedWorkspaceBindings(installation?: PluginApplicationInstallation | null): Promise<Connector[]> {
        if (!installation?.workspaceId || !installation.tenantId) return []
        return this.connectorRepository.find({
            where: {
                tenantId: installation.tenantId,
                organizationId: installation.organizationId ?? IsNull(),
                scopeType: 'workspace',
                workspaceId: installation.workspaceId,
                authorizationMode: 'shared'
            }
        })
    }

    private invalidSelection(): never {
        throw new BadRequestException(
            t('server-ai:Error.ApplicationConnectorSelectionInvalid', {
                defaultValue:
                    'Select an available connector configuration for this application requirement and try again.'
            })
        )
    }
}
