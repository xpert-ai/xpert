import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { EntityManager } from 'typeorm'
import {
    LanguagesEnum,
    WorkflowNodeTypeEnum,
    type IWFNMiddleware,
    type PluginMarketplaceAppAssistantSuite,
    type PluginTemplateApplicationSummary
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Connector } from '../../connector/connector.entity'
import { ConnectorProviderService } from '../../connector/connector-provider.service'
import { Xpert } from '../../xpert/xpert.entity'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { connectApplicationSuite } from '../application-suite/plugin-application-suite'
import { PluginApplicationService } from '../application/plugin-application.service'
import { PluginApplicationConnectorsService } from './plugin-application-connectors.service'

const application: PluginTemplateApplicationSummary = {
    id: '@acme/hiring:talent-scout',
    pluginName: '@acme/hiring',
    appName: 'talent-scout',
    displayName: 'Talent Scout',
    scope: 'organization',
    assistantTemplateKey: 'coordinator',
    config: {
        scope: 'organization',
        assistantTemplateKey: 'coordinator',
        workspace: { mode: 'dedicated', sharing: 'private', name: 'Talent Scout Workspace' },
        connectors: [
            {
                key: 'recruiting_mail',
                provider: 'mail',
                label: { en_US: 'Recruiting Email', zh_Hans: '招聘邮箱' },
                optional: true
            }
        ]
    }
}

describe('PluginApplicationConnectorsService and connector binding', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.English)
    })

    afterEach(() => jest.restoreAllMocks())

    it('computes connector requirements with optional flag preserved and never exposes credentials', async () => {
        const connector = Object.assign(new Connector(), {
            id: 'binding-mail-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            scopeType: 'workspace',
            workspaceId: 'ws-app-1',
            provider: 'mail',
            authorizationMode: 'shared',
            status: 'active',
            profile: { email: 'hr@acme.com' },
            credentialCiphertext: 'ciphertext-never-exposed'
        })
        const module = await Test.createTestingModule({
            providers: [
                PluginApplicationConnectorsService,
                {
                    provide: XpertTemplateService,
                    useValue: {
                        getTemplateDetail: jest.fn(async () => ({
                            export_data: JSON.stringify({
                                nodes: [
                                    {
                                        type: 'workflow',
                                        key: 'mail-mw',
                                        entity: {
                                            type: WorkflowNodeTypeEnum.MIDDLEWARE,
                                            provider: 'ConnectorMiddleware',
                                            options: { provider: 'mail' }
                                        }
                                    },
                                    {
                                        type: 'workflow',
                                        key: 'feishu-mw',
                                        entity: {
                                            type: WorkflowNodeTypeEnum.MIDDLEWARE,
                                            provider: 'ConnectorMiddleware',
                                            options: { provider: 'feishu' }
                                        }
                                    }
                                ]
                            })
                        }))
                    }
                },
                {
                    provide: ConnectorProviderService,
                    useValue: {
                        findRuntime: jest.fn(async (provider: string) =>
                            provider === 'mail'
                                ? { definition: { provider: 'mail', label: { en_US: 'Mail' } } }
                                : undefined
                        )
                    }
                },
                {
                    provide: getRepositoryToken(Connector),
                    useValue: { find: jest.fn(async () => [connector]) }
                },
                {
                    provide: getRepositoryToken(PluginApplicationInstallation),
                    useValue: { save: jest.fn() }
                }
            ]
        }).compile()

        const service = module.get(PluginApplicationConnectorsService)
        const installation: PluginApplicationInstallation = Object.assign(new PluginApplicationInstallation(), {
            id: 'inst-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            workspaceId: 'ws-app-1',
            resourceRefs: { 'connector:recruiting_mail': 'binding-mail-1' }
        })

        const requirements = await service.preflight(application, installation)
        expect(requirements).toEqual([
            {
                key: 'recruiting_mail',
                provider: 'mail',
                label: { en_US: 'Recruiting Email', zh_Hans: '招聘邮箱' },
                optional: true,
                providerAvailable: true,
                status: 'active',
                bindingId: 'binding-mail-1',
                workspaceId: 'ws-app-1',
                profile: { email: 'hr@acme.com' }
            },
            {
                key: 'feishu',
                provider: 'feishu',
                label: 'feishu',
                optional: false,
                providerAvailable: false,
                status: 'not_configured',
                bindingId: null,
                workspaceId: 'ws-app-1',
                profile: null
            }
        ])
        expect(JSON.stringify(requirements)).not.toContain('ciphertext-never-exposed')
        const update = jest.fn(async () => ({ affected: 1 }))
        const lock = jest.fn(async () => installation)
        const select = jest.fn(async ({ where }) => (where.provider === connector.provider ? connector : null))
        const manager = {
            getRepository: (entity: unknown) =>
                entity === PluginApplicationInstallation ? { update, findOne: lock } : { findOne: select }
        }
        Object.assign(module.get(getRepositoryToken(PluginApplicationInstallation)), {
            manager: { transaction: jest.fn(async (operation) => operation(manager)) }
        })
        const tx = Object.assign(Object.create(EntityManager.prototype), manager)
        const selection = { key: 'recruiting_mail', bindingId: connector.id }
        installation.resourceRefs = { 'connector:recruiting_mail': 'deleted' }
        select.mockResolvedValueOnce(null)
        await expect(service.bind(application, selection, installation, tx)).rejects.toThrow()
        expect(update).not.toHaveBeenCalled()
        expect(select).toHaveBeenCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }))
        installation.status = 'initializing'
        await service.syncManagedReferences(application, installation)
        expect(update).not.toHaveBeenCalled()
        expect((await service.preflight(application, installation))[0]).toMatchObject({
            status: 'not_configured',
            bindingId: null,
            profile: null
        })
        update.mockResolvedValueOnce({ affected: 0 })
        await expect(service.bind(application, selection, installation, tx)).rejects.toThrow()
        expect(installation.resourceRefs['connector:recruiting_mail']).toBe('deleted')
        await service.bind(application, selection, installation, tx)
        expect((await service.preflight(application, installation))[0].bindingId).toBe(connector.id)
        update.mockClear()
        installation.resourceRefs = {}
        installation.status = 'ready'
        await service.syncManagedReferences(application, installation)
        expect(update).not.toHaveBeenCalled()
        expect((await service.preflight(application, installation))[0]).toMatchObject({ status: 'not_configured' })
        installation.status = 'initializing'
        await service.syncManagedReferences(application, installation)
        expect(lock).toHaveBeenCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }))
        expect(select).toHaveBeenCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }))
        expect(installation.resourceRefs).toEqual({ 'connector:recruiting_mail': connector.id })
        connector.status = 'error'
        expect((await service.preflight(application, installation))[0]).toMatchObject({
            status: 'error',
            bindingId: connector.id
        })
        connector.status = 'active'
        connector.credentialCiphertext = ''
        expect((await service.preflight(application, installation))[0].status).toBe('error')
    })

    it('keeps application connector defaults out of suite assistant drafts', () => {
        const suite: PluginMarketplaceAppAssistantSuite = {
            version: '1.0',
            coordinatorAgentKey: 'coordinator',
            roles: [{ key: 'reviewer', templateKey: 'reviewer-tpl', primaryAgentKey: 'reviewer-agent' }]
        }
        const roleAssistant = Object.assign(new Xpert(), {
            id: 'role-xpert-1',
            options: { templateSource: { pluginName: '@acme/hiring', templateKey: 'reviewer-tpl' } }
        })
        const coordinator = Object.assign(new Xpert(), {
            id: 'coord-xpert-1',
            agent: { key: 'coordinator' },
            draft: {
                team: { agent: { key: 'coordinator' } },
                nodes: [
                    { type: 'agent', key: 'coordinator', position: { x: 0, y: 0 }, entity: { key: 'coordinator' } },
                    {
                        type: 'workflow',
                        key: 'mail-connector',
                        position: { x: 100, y: 0 },
                        entity: {
                            id: 'mail-connector',
                            key: 'mail-connector',
                            type: WorkflowNodeTypeEnum.MIDDLEWARE,
                            provider: 'ConnectorMiddleware',
                            options: { provider: 'mail' }
                        }
                    }
                ],
                connections: []
            }
        })

        const bound = connectApplicationSuite(coordinator, suite, new Map([['reviewer', roleAssistant]]))
        const mailNode = bound.nodes.find((node) => node.key === 'mail-connector')
        const mailEntity =
            mailNode?.type === 'workflow' && mailNode.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE
                ? (mailNode.entity as IWFNMiddleware)
                : undefined
        expect(mailEntity?.options).toEqual({
            provider: 'mail'
        })
    })

    it('does not block initialization when connectors are optional, and blocks required missing or unconfigured connectors', async () => {
        const makeService = (connectorRequirements: unknown[]) => {
            const service = Object.create(PluginApplicationService.prototype) as PluginApplicationService
            Object.assign(service, {
                assistantModels: { preflight: jest.fn(async () => ({ required: false, models: [] })) },
                applicationToolsets: { preflight: jest.fn(async () => []) },
                applicationConnectors: { preflight: jest.fn(async () => connectorRequirements) },
                findCurrentInstallation: jest.fn(async () => null)
            })
            return service
        }

        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const optionalPreflight = await makeService([
            {
                key: 'recruiting_mail',
                provider: 'mail',
                label: 'Mail',
                optional: true,
                providerAvailable: false,
                status: 'not_configured',
                bindingId: null,
                workspaceId: null,
                profile: null
            }
        ])['getPreflightForApplication'](application, null)
        expect(optionalPreflight.canInitialize).toBe(true)
        expect(optionalPreflight.reason).toBeUndefined()

        const missingProviderPreflight = await makeService([
            {
                key: 'recruiting_mail',
                provider: 'mail',
                label: 'Mail',
                optional: false,
                providerAvailable: false,
                status: 'not_configured',
                bindingId: null,
                workspaceId: null,
                profile: null
            }
        ])['getPreflightForApplication'](application, null)
        expect(missingProviderPreflight.canInitialize).toBe(false)
        expect(missingProviderPreflight.reason).toBe('connector_provider_required')

        const unconfiguredPreflight = await makeService([
            {
                key: 'recruiting_mail',
                provider: 'mail',
                label: 'Mail',
                optional: false,
                providerAvailable: true,
                status: 'not_configured',
                bindingId: null,
                workspaceId: null,
                profile: null
            }
        ])['getPreflightForApplication'](application, null)
        expect(unconfiguredPreflight.canInitialize).toBe(false)
        expect(unconfiguredPreflight.reason).toBe('connector_configuration_required')
    })
})
