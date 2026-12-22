import { ApplicationKnowledgebasesService } from './application-knowledgebases.service'
import { KnowledgebaseApplicationService } from '../../knowledgebase/management/knowledgebase-application.service'
import { ListAgentPluginApplicationsQuery } from '../../agent-plugin/applications/queries/list-applications.query'
import { loadedApplications } from './loaded-applications'
import {
    AiModelTypeEnum,
    AiProviderRole,
    LanguagesEnum,
    ModelFeature,
    PLUGIN_APPLICATION_INSTALLATION_STATUS,
    RolesEnum
} from '@xpert-ai/contracts'
import { RequestContext, SYSTEM_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
import { NotFoundException } from '@nestjs/common'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { ApplicationAssistantModelsService } from './application-assistant-models.service'
import { PluginApplicationService } from './plugin-application.service'
import { CopilotOneByRoleQuery, FindCopilotModelsQuery } from '../../copilot/queries'

function withToolsets(service: PluginApplicationService) {
    Object.assign(service, {
        assistantModels: new ApplicationAssistantModelsService(
            service['xpertRepo'],
            service['workspaceRepo'],
            { getTemplateModelSetup: jest.fn().mockResolvedValue({ requiresModel: false }) } as never,
            service['assistantSuites'],
            service['queryBus']
        ),
        initializationLocks: { run: async (_key: string, action: () => Promise<unknown>) => action() },
        applicationAccess: {
            assertMembership: jest.fn().mockResolvedValue(undefined),
            assertCanInitialize: jest.fn().mockResolvedValue(undefined)
        },
        applicationToolsets: {
            preflight: jest.fn().mockResolvedValue([]),
            prepare: jest.fn().mockResolvedValue([]),
            ensure: jest.fn().mockResolvedValue(undefined),
            rollback: jest.fn().mockResolvedValue(undefined),
            healthy: jest.fn().mockResolvedValue(true)
        }
    })
    return service
}

describe('PluginApplicationService', () => {
    afterEach(() => {
        jest.restoreAllMocks()
    })

    function createService(
        contents: unknown[],
        scopeKey = SYSTEM_GLOBAL_SCOPE,
        queryBus: { execute?: (query: object) => Promise<unknown> } = {},
        marketplace: object = {}
    ) {
        return withToolsets(
            new PluginApplicationService(
                {} as never,
                { validate: jest.fn(), save: jest.fn() } as never,
                { findOne: jest.fn().mockResolvedValue(null) } as never,
                {} as never,
                {} as never,
                {} as never,
                {} as never,
                {} as never,
                {} as never,
                {
                    execute: (query: object) =>
                        query instanceof ListAgentPluginApplicationsQuery
                            ? Promise.resolve([])
                            : queryBus.execute?.(query)
                } as never,
                {} as never,
                [
                    {
                        name: '@acme/plugin-example-app',
                        packageName: '@acme/plugin-example-app@0.2.2',
                        scopeKey,
                        instance: {
                            meta: {
                                name: '@acme/plugin-example-app',
                                version: '0.2.2',
                                targetAppMeta: {
                                    xpert: { marketplace: { ...marketplace, contents } }
                                }
                            }
                        }
                    }
                ] as never
            )
        )
    }

    it('requires a confirmed first assignment and routes ready edits through the scoped initializer only', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        const input = { pluginName: '@acme/plugin-example-app', appName: 'example', operationId: 'op' }
        const service = createService([
            {
                type: 'app',
                name: input.appName,
                appRoles: [{ key: 'reviewer' }],
                appConfig: { scope: 'organization', assistantTemplateKey: 'review', workspace: { name: 'Test' } }
            }
        ])
        const assignments = { 'assistant:primary': { roleKey: 'reviewer', appointmentId: null } }
        const save = jest.fn()
        const row = Object.assign(new PluginApplicationInstallation(), {
            status: PLUGIN_APPLICATION_INSTALLATION_STATUS.READY,
            xpertId: 'review-assistant'
        })
        const findOne = jest.fn().mockResolvedValueOnce(null).mockResolvedValue(row)
        const refreshHealth = jest.fn().mockResolvedValue(row)
        const toStatus = jest.fn().mockResolvedValue({ status: 'ready' })
        Object.assign(service, { installationRepo: { findOne }, appointments: { save }, refreshHealth, toStatus })
        await expect(service.initialize(input)).rejects.toThrow()
        expect(save).not.toHaveBeenCalled()
        await expect(service.initialize({ ...input, roleAssignments: assignments })).resolves.toEqual({
            status: 'ready'
        })
        expect(save).toHaveBeenCalledWith(
            expect.objectContaining({ appRoles: [{ key: 'reviewer' }] }),
            row,
            assignments,
            false,
            undefined
        )
        const sharing = {
            'assistant:primary': { userIds: ['00000000-0000-4000-8000-000000000001'], groupIds: [], revision: null }
        }
        await service.initialize({ ...input, roleAssignments: assignments }, {}, sharing)
        expect(save).toHaveBeenLastCalledWith(expect.anything(), row, assignments, false, sharing)
        await service.initialize(input)
        expect(save).toHaveBeenCalledTimes(2)
        expect(refreshHealth).toHaveBeenCalledTimes(3)
    })

    it('projects authorized model metadata while preserving connection identity and excluding secrets', async () => {
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.SimplifiedChinese)
        const execute = jest.fn().mockResolvedValue(
            ['first', 'second'].map((id) => ({
                id,
                name: `${id} connection`,
                credentials: { key: 'never-expose' },
                providerWithModels: {
                    provider: 'shared-provider',
                    label: { en_US: 'Provider', zh_Hans: '供应商' },
                    icon_small: { en_US: 'icon.svg', zh_Hans: 'icon-zh.svg' },
                    urlPrefix: 'https://api.example.com/api/ai-model/provider/shared-provider',
                    organizationQuery: '?organizationId=organization',
                    credentials: { key: 'never-expose' },
                    models: [
                        {
                            model: 'family/model',
                            model_type: AiModelTypeEnum.LLM,
                            label: 'Shared name',
                            features: [ModelFeature.VISION],
                            model_properties: { context_size: '128000', secret: 'never-expose' },
                            options: { token: 'never-expose' }
                        },
                        { model: 'text-only', model_type: AiModelTypeEnum.LLM, label: 'Text only', features: [] }
                    ]
                }
            }))
        )
        const service = createService([], SYSTEM_GLOBAL_SCOPE, { execute })
        const models = await service['modelOptions'](AiModelTypeEnum.LLM, ModelFeature.VISION)
        expect(models).toEqual(
            ['first', 'second'].map((id) => ({
                id: `${id}/family%2Fmodel`,
                copilotId: id,
                model: 'family/model',
                label: 'Shared name',
                modelType: AiModelTypeEnum.LLM,
                provider: {
                    id: 'shared-provider',
                    label: '供应商',
                    iconUrl:
                        'https://api.example.com/api/ai-model/provider/shared-provider/icon_small/zh_Hans?organizationId=organization'
                },
                connectionName: `${id} connection`,
                features: [ModelFeature.VISION],
                contextWindow: 128000
            }))
        )
        expect(execute).toHaveBeenCalledWith(new FindCopilotModelsQuery(AiModelTypeEnum.LLM))
        expect(JSON.stringify(models)).not.toContain('never-expose')
    })

    it.each(['private', 'organization', undefined])('normalizes %s sharing to private', async (sharing) => {
        const workspace = Object.freeze({ mode: 'dedicated', name: 'Example App Workspace', sharing })
        const service = createService([
            {
                type: 'assistant-template',
                name: 'example-assistant',
                displayName: 'Example Assistant'
            },
            {
                type: 'app',
                name: 'example-app',
                displayName: 'Example App',
                appConfig: {
                    scope: 'organization',
                    assistantTemplateKey: 'example-assistant',
                    workspace
                }
            }
        ])

        expect(await service['resolveApplication']('@acme/plugin-example-app', 'example-app')).toMatchObject({
            pluginVersion: '0.2.2',
            templateId: '@acme/plugin-example-app:example-assistant',
            templateVersion: '0.2.2',
            application: {
                id: '@acme/plugin-example-app:example-app',
                scope: 'organization',
                assistantTemplateKey: 'example-assistant',
                config: { workspace: { sharing: 'private' } }
            }
        })
    })

    it('returns trusted App configuration, marketplace metadata and scoped status in the catalog', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(null)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(null)
        const service = createService(
            [
                {
                    type: 'app',
                    name: 'example-app',
                    displayName: 'Example App',
                    tags: ['business-operations', 'multi-agent'],
                    appConfig: {
                        scope: 'organization',
                        assistantTemplateKey: 'example-assistant',
                        workspace: {
                            mode: 'dedicated',
                            name: 'Example App Workspace',
                            sharing: 'organization'
                        }
                    }
                }
            ],
            SYSTEM_GLOBAL_SCOPE,
            {},
            {
                category: 'business-operations',
                subcategory: 'factory',
                featured: true,
                updatedAt: '2026-08-30T00:00:00.000Z'
            }
        )

        await expect(service.getCatalog()).resolves.toEqual([
            expect.objectContaining({
                application: expect.objectContaining({
                    id: '@acme/plugin-example-app:example-app',
                    assistantTemplateKey: 'example-assistant'
                }),
                marketplace: {
                    category: 'business-operations',
                    subcategory: 'factory',
                    featured: true,
                    tags: ['business-operations', 'multi-agent'],
                    updatedAt: '2026-08-30T00:00:00.000Z'
                },
                status: expect.objectContaining({
                    appId: '@acme/plugin-example-app:example-app',
                    status: 'not_installed',
                    initializationAccess: 'organization_required'
                })
            })
        ])
    })

    it('returns one card in the preferred personal scope and keeps full-size artwork in detail', async () => {
        const cover = 'https://cdn.example.com/first.webp'
        const second = 'https://cdn.example.com/second.webp'
        const service = createService([
            {
                type: 'app',
                name: 'example-app',
                icon: { type: 'svg', value: '<svg/>' },
                appConfig: {
                    scope: ['organization', 'personal'],
                    assistantTemplateKey: 'assistant',
                    workspace: { mode: 'dedicated', name: 'Example' },
                    presentation: { screenshots: [cover, second], tagline: 'Card summary' }
                }
            }
        ])
        const cards = await service.getCards()
        expect(cards).toHaveLength(1)
        expect(cards[0]).toMatchObject({
            hasCardImages: true,
            application: {
                scope: 'personal',
                icon: { type: 'svg', value: '<svg/>' },
                config: { presentation: { tagline: 'Card summary' } }
            },
            status: { installationScope: 'personal' }
        })
        expect(JSON.stringify(cards)).not.toContain(cover)
        expect(await service.getCardImages('@acme/plugin-example-app', 'example-app')).toMatchObject({ cover })
        const detail = await service.getDetail('@acme/plugin-example-app', 'example-app')
        expect(detail.application.config.presentation?.screenshots).toEqual([cover, second])
    })

    it.each([
        [undefined, ['https://cdn.example.com/marketplace.webp']],
        [[], []],
        [['/app-cover.png'], ['/app-cover.png']]
    ])('uses the same cover precedence for catalog and detail (%j)', async (screenshots, expected) => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(null)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(null)
        const service = createService(
            [
                {
                    type: 'app',
                    name: 'example-app',
                    appConfig: {
                        scope: 'organization',
                        assistantTemplateKey: 'example-assistant',
                        workspace: { mode: 'dedicated', name: 'Example' },
                        presentation: { screenshots }
                    }
                }
            ],
            SYSTEM_GLOBAL_SCOPE,
            {},
            { screenshots: ['https://cdn.example.com/marketplace.webp'] }
        )

        const catalog = await service.getCatalog()
        const detail = await service.getDetail('@acme/plugin-example-app', 'example-app')
        expect(catalog[0].application.config.presentation?.screenshots).toEqual(expected)
        expect(detail.application.config.presentation?.screenshots).toEqual(expected)
    })

    it('skips screenshot resolution for organization setup without modifying full app reads', async () => {
        const screenshots = ['data:image/png;base64,AAAA', 'assets/preview.png']
        const service = createService([
            {
                type: 'app',
                name: 'sample',
                appConfig: {
                    scope: 'organization',
                    workspace: { mode: 'dedicated', name: 'Sample' },
                    assistantTemplateKey: 'assistant',
                    presentation: { tagline: 'Visible', screenshots }
                }
            }
        ])
        const queries = jest.spyOn(service['queryBus'], 'execute')
        const updates = { canUpdate: jest.fn() }
        Object.assign(service, { applicationUpdates: updates })
        const catalog = await service.getCatalog('organization', { setup: true })
        expect(queries).toHaveBeenCalledWith(new ListAgentPluginApplicationsQuery('organization', false))
        const detail = await service.getDetail('@acme/plugin-example-app', 'sample', 'organization', { setup: true })
        for (const result of [catalog[0], detail]) {
            expect(result.application.config.presentation).toStrictEqual({ tagline: 'Visible' })
            expect(result.status).toMatchObject({ status: 'not_installed' })
        }
        expect(detail.preflight).toBeDefined()
        expect(detail.canUpdate).toBe(false)
        expect(updates.canUpdate).not.toHaveBeenCalled()
        expect((await service.getCatalog())[0].application.config.presentation.screenshots).toEqual(screenshots)
        const overview = await service.getOverview({
            pluginName: '@acme/plugin-example-app',
            appName: 'sample',
            installationScope: 'organization'
        })
        expect(overview.application.config.presentation?.tagline).toBe('Visible')
        expect(overview.application.config.presentation?.screenshots?.length).toBeGreaterThan(0)
        expect(overview.application.config).not.toHaveProperty('workspace')
        expect(overview.status).not.toHaveProperty('workspaceId')
        expect(overview).not.toHaveProperty('preflight')
        expect(overview).not.toHaveProperty('roleAssignments')
        const full = await service.getDetail('@acme/plugin-example-app', 'sample')
        expect(full.application.config.presentation.screenshots).toEqual(screenshots)
    })

    it('does not infer an App configuration from names or an Assistant template alone', async () => {
        const service = createService([
            {
                type: 'assistant-template',
                name: 'example-assistant',
                displayName: 'Example Assistant'
            },
            {
                type: 'app',
                name: 'example-app',
                displayName: 'Example App'
            }
        ])

        await expect(service['resolveApplication']('@acme/plugin-example-app', 'example-app')).rejects.toThrow(
            NotFoundException
        )
    })

    it('does not resolve an App contribution loaded for another organization', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        const service = createService(
            [
                {
                    type: 'app',
                    name: 'example-app',
                    appConfig: {
                        scope: 'organization',
                        assistantTemplateKey: 'example-assistant',
                        workspace: { mode: 'dedicated', name: 'Example App Workspace', sharing: 'organization' }
                    }
                }
            ],
            'org-2'
        )

        await expect(service['resolveApplication']('@acme/plugin-example-app', 'example-app')).rejects.toThrow(
            NotFoundException
        )
    })

    it('does not enumerate organization models for a role that cannot initialize Apps', async () => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.VIEWER } } as never)
        const service = createService([
            {
                type: 'app',
                name: 'example-app',
                appConfig: {
                    scope: 'organization',
                    assistantTemplateKey: 'example-assistant',
                    workspace: {
                        mode: 'dedicated',
                        name: 'Example App Workspace',
                        sharing: 'organization'
                    },
                    modelRequirements: { embedding: true, vision: true }
                }
            }
        ])
        const application = (await service['resolveApplication']('@acme/plugin-example-app', 'example-app')).application

        await expect(service['getPreflightForApplication'](application)).resolves.toMatchObject({
            canInitialize: false,
            reason: 'role_required',
            embeddingModels: [],
            visionModels: []
        })
    })

    it('returns organization role defaults independently from provider catalog order', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.ADMIN } } as never)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const queryBus = {
            execute: jest.fn(async (query: FindCopilotModelsQuery | CopilotOneByRoleQuery) => {
                if (query instanceof FindCopilotModelsQuery) {
                    if (query.type === AiModelTypeEnum.TEXT_EMBEDDING) {
                        return [
                            {
                                id: 'embedding-copilot',
                                providerWithModels: {
                                    models: [
                                        {
                                            model: 'multimodal-embedding-v1',
                                            label: 'Multimodal Embedding',
                                            model_type: AiModelTypeEnum.TEXT_EMBEDDING
                                        },
                                        {
                                            model: 'text-embedding-v4',
                                            label: 'Text Embedding v4',
                                            model_type: AiModelTypeEnum.TEXT_EMBEDDING
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                    return [
                        {
                            id: 'primary-copilot',
                            providerWithModels: {
                                models: [
                                    {
                                        model: 'qwen-plus',
                                        label: 'Qwen Plus',
                                        model_type: AiModelTypeEnum.LLM,
                                        features: []
                                    },
                                    {
                                        model: 'qwen-vl-plus',
                                        label: 'Qwen VL Plus',
                                        model_type: AiModelTypeEnum.LLM,
                                        features: [ModelFeature.VISION]
                                    }
                                ]
                            }
                        }
                    ]
                }
                if (query.role === AiProviderRole.Embedding) {
                    return {
                        id: 'embedding-copilot',
                        copilotModel: { model: 'text-embedding-v4', modelType: AiModelTypeEnum.TEXT_EMBEDDING }
                    }
                }
                return {
                    id: 'primary-copilot',
                    copilotModel: { model: 'qwen-vl-plus', modelType: AiModelTypeEnum.LLM }
                }
            })
        }
        const service = createService(
            [
                {
                    type: 'app',
                    name: 'example-app',
                    appConfig: {
                        scope: 'organization',
                        assistantTemplateKey: 'example-assistant',
                        workspace: { mode: 'dedicated', name: 'Example App Workspace', sharing: 'organization' },
                        modelRequirements: { primary: true, embedding: true, vision: true }
                    }
                }
            ],
            SYSTEM_GLOBAL_SCOPE,
            queryBus
        )
        const application = (await service['resolveApplication']('@acme/plugin-example-app', 'example-app')).application

        await expect(service['getPreflightForApplication'](application)).resolves.toMatchObject({
            canInitialize: true,
            defaultEmbeddingModelId: 'embedding-copilot/text-embedding-v4',
            defaultVisionModelId: 'primary-copilot/qwen-vl-plus',
            embeddingModels: [
                { id: 'embedding-copilot/multimodal-embedding-v1' },
                { id: 'embedding-copilot/text-embedding-v4' }
            ],
            visionModels: [{ id: 'primary-copilot/qwen-vl-plus' }]
        })
    })

    it('uses the server-authorized organization default when initialization omits a model id', async () => {
        const queryBus = {
            execute: jest.fn(async (query: FindCopilotModelsQuery) => {
                if (query.type !== AiModelTypeEnum.TEXT_EMBEDDING) return []
                return [
                    {
                        id: 'embedding-copilot',
                        providerWithModels: {
                            models: [
                                {
                                    model: 'text-embedding-v4',
                                    label: 'Text Embedding v4',
                                    model_type: AiModelTypeEnum.TEXT_EMBEDDING
                                }
                            ]
                        }
                    }
                ]
            })
        }
        const service = createService([], SYSTEM_GLOBAL_SCOPE, queryBus)

        await expect(
            service['resolveRequiredModel'](
                undefined,
                AiModelTypeEnum.TEXT_EMBEDDING,
                undefined,
                'embedding-copilot/text-embedding-v4'
            )
        ).resolves.toMatchObject({
            config: {
                copilotId: 'embedding-copilot',
                model: 'text-embedding-v4',
                modelType: AiModelTypeEnum.TEXT_EMBEDDING
            }
        })
    })

    it('returns a healthy ready installation without requiring models again', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.ADMIN } } as never)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)

        const installation = Object.assign(new PluginApplicationInstallation(), {
            id: 'installation-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            pluginName: '@acme/plugin-example-app',
            appName: 'example-app',
            declaredScope: 'organization',
            scopeKey: 'org-1',
            status: PLUGIN_APPLICATION_INSTALLATION_STATUS.READY,
            workspaceId: 'workspace-1',
            xpertId: 'xpert-1',
            knowledgebaseIds: []
        })
        const installationRepo = {
            findOne: jest.fn().mockResolvedValue(installation),
            save: jest.fn()
        }
        const workspaceRepo = { exists: jest.fn().mockResolvedValue(true) }
        const knowledgebaseRepo = { exists: jest.fn().mockResolvedValue(true) }
        const xpertRepo = {
            exists: jest.fn().mockResolvedValue(true),
            findOne: jest.fn().mockResolvedValue({ id: 'xpert-1', slug: 'example-app' })
        }
        const queryBus = { execute: jest.fn() }
        const service = withToolsets(
            new PluginApplicationService(
                {} as never,
                { validate: jest.fn(), save: jest.fn() } as never,
                installationRepo as never,
                workspaceRepo as never,
                new ApplicationKnowledgebasesService(
                    installationRepo as never,
                    new KnowledgebaseApplicationService(knowledgebaseRepo as never, {} as never)
                ),
                xpertRepo as never,
                {} as never,
                {} as never,
                {} as never,
                queryBus as never,
                {} as never,
                [
                    {
                        name: '@acme/plugin-example-app',
                        packageName: '@acme/plugin-example-app@0.2.2',
                        scopeKey: SYSTEM_GLOBAL_SCOPE,
                        instance: {
                            meta: {
                                name: '@acme/plugin-example-app',
                                version: '0.2.2',
                                targetAppMeta: {
                                    xpert: {
                                        marketplace: {
                                            contents: [
                                                {
                                                    type: 'app',
                                                    name: 'example-app',
                                                    appConfig: {
                                                        scope: 'organization',
                                                        assistantTemplateKey: 'example-assistant',
                                                        workspace: {
                                                            mode: 'dedicated',
                                                            name: 'Example App Workspace',
                                                            sharing: 'organization'
                                                        },
                                                        modelRequirements: { embedding: true, vision: true }
                                                    }
                                                }
                                            ]
                                        }
                                    }
                                }
                            }
                        }
                    }
                ] as never
            )
        )

        await expect(
            service.initialize({
                pluginName: '@acme/plugin-example-app',
                appName: 'example-app',
                operationId: 'retry-1'
            })
        ).resolves.toMatchObject({ status: 'ready', assistantSlug: 'example-app' })
        expect(queryBus.execute).not.toHaveBeenCalled()
        expect(installationRepo.save).not.toHaveBeenCalled()
    })

    const initializationCases = [
        'new',
        'agent-plugin',
        'personal',
        'repair-missing-workspace',
        'repair-existing-workspace',
        'repair-knowledgebases',
        'repair-knowledgebases-missing-middle',
        'failed-template',
        'configured',
        'configured-failed-template',
        'suite-failed'
    ]
    it.each(initializationCases)('initializes %s without opening workspace access', async (scenario) => {
        const pluginName = scenario === 'agent-plugin' ? 'agent-plugin/example-app' : '@acme/plugin-example-app'
        const personal = scenario === 'personal'
        const isNew =
            personal ||
            scenario === 'agent-plugin' ||
            scenario === 'new' ||
            scenario === 'failed-template' ||
            scenario === 'suite-failed'
        const configured = scenario.startsWith('configured')
        const repairsKnowledgebases = scenario.startsWith('repair-knowledgebases')
        const missingMiddle = scenario === 'repair-knowledgebases-missing-middle'
        const hasWorkspace = scenario === 'repair-existing-workspace' || configured || repairsKnowledgebases
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('installer-1')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.ADMIN } } as never)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)

        const degraded = Object.assign(new PluginApplicationInstallation(), {
            id: 'installation-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            pluginName,
            appName: 'example-app',
            declaredScope: personal ? 'personal' : 'organization',
            ownerUserId: personal ? 'installer-1' : null,
            scopeKey: personal ? 'personal:org-1:installer-1' : 'org-1',
            status: configured
                ? PLUGIN_APPLICATION_INSTALLATION_STATUS.CONFIGURING
                : PLUGIN_APPLICATION_INSTALLATION_STATUS.DEGRADED,
            workspaceId: isNew ? null : 'workspace-1',
            xpertId: isNew || configured ? null : 'xpert-1',
            resourceRefs: configured ? { 'toolset:test': 'managed-toolset' } : {},
            knowledgebaseIds: repairsKnowledgebases ? ['knowledge-1', 'knowledge-2', 'knowledge-3'] : []
        })
        const claimed = Object.assign(new PluginApplicationInstallation(), {
            ...degraded,
            status: PLUGIN_APPLICATION_INSTALLATION_STATUS.INITIALIZING
        })
        const savedKnowledgebaseIds: string[][] = []
        const installationRepo = {
            findOne: jest
                .fn()
                .mockResolvedValueOnce(isNew ? null : degraded)
                .mockResolvedValueOnce(isNew ? null : degraded)
                .mockResolvedValueOnce(claimed),
            create: jest.fn().mockReturnValue(claimed),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            save: jest.fn(async (value: PluginApplicationInstallation) => {
                savedKnowledgebaseIds.push([...(value.knowledgebaseIds ?? [])])
                return value
            })
        }
        const commandBus = {
            execute: jest.fn().mockResolvedValue({ xpert: { id: 'xpert-1', slug: 'example-app' } })
        }
        const existingWorkspace = { id: 'workspace-1', settings: { access: { visibility: 'organization-shared' } } }
        const workspaceService = {
            create: jest.fn().mockResolvedValue({ id: 'replacement-workspace' }),
            delete: jest.fn().mockResolvedValue(undefined)
        }
        const knowledgebaseService = {
            create: jest.fn().mockResolvedValue({ id: 'replacement-knowledge' }),
            findOneOrFail: jest.fn().mockResolvedValue({ success: false })
        }
        const knowledgebaseRepo = {
            findOne: jest.fn(async ({ where: { id } }: { where: { id: string } }) =>
                missingMiddle && id === 'knowledge-2' ? null : { id }
            )
        }
        const service = withToolsets(
            new PluginApplicationService(
                {} as never,
                { validate: jest.fn(), save: jest.fn() } as never,
                installationRepo as never,
                { findOne: jest.fn().mockResolvedValue(hasWorkspace ? existingWorkspace : null) } as never,
                new ApplicationKnowledgebasesService(
                    installationRepo as never,
                    new KnowledgebaseApplicationService(knowledgebaseRepo as never, knowledgebaseService as never)
                ),
                {
                    findOne: jest.fn().mockResolvedValue({ id: 'xpert-1', slug: 'example-app' })
                } as never,
                workspaceService as never,
                { validateName: jest.fn().mockResolvedValue(true) } as never,
                commandBus as never,
                { execute: jest.fn() } as never,
                {} as never,
                [
                    {
                        name: '@acme/plugin-example-app',
                        packageName: '@acme/plugin-example-app@0.2.2',
                        scopeKey: SYSTEM_GLOBAL_SCOPE,
                        instance: {
                            meta: {
                                name: '@acme/plugin-example-app',
                                version: '0.2.2',
                                targetAppMeta: {
                                    xpert: {
                                        marketplace: {
                                            contents: [
                                                {
                                                    type: 'app',
                                                    name: 'example-app',
                                                    appConfig: {
                                                        scope: ['organization', 'personal'],
                                                        assistantTemplateKey: 'example-assistant',
                                                        knowledgebases: personal
                                                            ? [
                                                                  {
                                                                      key: 'private',
                                                                      name: 'Private knowledge',
                                                                      permission: 'organization'
                                                                  }
                                                              ]
                                                            : repairsKnowledgebases
                                                              ? [1, 2, 3].map((index) => ({
                                                                    key: `kb-${index}`,
                                                                    name: `Knowledge ${index}`
                                                                }))
                                                              : [],
                                                        ...(scenario === 'suite-failed'
                                                            ? {
                                                                  assistantSuite: {
                                                                      version: '1',
                                                                      coordinatorAgentKey: 'Main',
                                                                      roles: [
                                                                          {
                                                                              key: 'writer',
                                                                              templateKey: 'writer',
                                                                              primaryAgentKey: 'Writer'
                                                                          }
                                                                      ]
                                                                  }
                                                              }
                                                            : {}),
                                                        workspace: {
                                                            mode: 'dedicated',
                                                            name: 'Example App Workspace',
                                                            sharing: 'organization'
                                                        }
                                                    }
                                                }
                                            ]
                                        }
                                    }
                                }
                            }
                        }
                    }
                ] as never
            )
        )

        if (scenario === 'agent-plugin') {
            const native = loadedApplications(service['loadedPlugins'])[0]
            const application = {
                ...native.application,
                pluginName,
                id: `${pluginName}:example-app`,
                templateId: `${pluginName}/example-assistant`
            }
            Object.assign(service, {
                loadedPlugins: [],
                queryBus: {
                    execute: jest.fn(async (query: object) => {
                        if (query instanceof ListAgentPluginApplicationsQuery)
                            return [
                                {
                                    source: 'agent-plugin',
                                    application,
                                    marketplace: { tags: [] },
                                    pluginVersion: 'package-digest',
                                    templateId: application.templateId,
                                    templateVersion: 'package-digest'
                                }
                            ]
                        return []
                    })
                }
            })
        }
        const ensureToolsets = jest
            .spyOn(service['applicationToolsets'], 'ensure')
            .mockImplementation(async (_prepared, installation, createdIds) => {
                installation.resourceRefs = { ...installation.resourceRefs, 'toolset:test': 'managed-toolset' }
                if (!configured) createdIds.created.push('managed-toolset')
            })
        if (scenario === 'suite-failed') {
            Object.assign(service, {
                assistantSuites: {
                    validate: jest.fn(),
                    healthy: jest.fn().mockResolvedValue(false),
                    ensure: jest.fn(async (_application, installation: PluginApplicationInstallation) => {
                        installation.resourceRefs = { ...installation.resourceRefs, 'role:writer': 'partial-writer' }
                        throw new Error('suite publish failed')
                    })
                }
            })
            await expect(
                service.initialize({
                    pluginName,
                    appName: 'example-app',
                    operationId: 'fail-suite'
                })
            ).rejects.toThrow('suite publish failed')
            expect(claimed.status).toBe('failed')
            expect(claimed.workspaceId).toBe('replacement-workspace')
            expect(claimed.resourceRefs).toMatchObject({
                'role:writer': 'partial-writer',
                'toolset:test': 'managed-toolset'
            })
            expect(service['applicationToolsets'].rollback).not.toHaveBeenCalled()
            expect(workspaceService.delete).not.toHaveBeenCalled()
            return
        }
        if (scenario.endsWith('failed-template')) {
            commandBus.execute.mockRejectedValueOnce(new Error('template failed'))
            await expect(
                service.initialize({
                    pluginName,
                    appName: 'example-app',
                    operationId: 'fail'
                })
            ).rejects.toThrow('template failed')
            expect(service['applicationToolsets'].rollback).toHaveBeenCalledWith(
                { created: configured ? [] : ['managed-toolset'], restored: [] },
                claimed
            )
            if (configured) {
                expect(workspaceService.delete).not.toHaveBeenCalled()
                expect(claimed.workspaceId).toBe('workspace-1')
                expect(claimed.resourceRefs?.['toolset:test']).toBe('managed-toolset')
            } else {
                expect(workspaceService.delete).toHaveBeenCalledWith('replacement-workspace')
                expect(claimed.resourceRefs?.['toolset:test']).toBeUndefined()
            }
            expect(claimed.status).toBe('failed')
            return
        }
        // Configuration is explicit and must survive the locked lifecycle's second preflight.
        const installOptions = { toolsetSourceIds: ['authorized-source'] }
        jest.spyOn(service['applicationToolsets'], 'preflight').mockImplementation(
            async (_application, _installation, options) => {
                if (!options?.toolsetSourceIds?.includes('authorized-source'))
                    throw new Error('Trusted tool source missing')
                return []
            }
        )
        await expect(
            service.initialize(
                {
                    pluginName,
                    appName: 'example-app',
                    operationId: 'repair-1',
                    installationScope: personal ? 'personal' : undefined
                },
                installOptions
            )
        ).resolves.toMatchObject({ status: 'ready', xpertId: 'xpert-1', assistantSlug: 'example-app' })
        if (scenario === 'agent-plugin') {
            expect(commandBus.execute).toHaveBeenCalledWith(
                expect.objectContaining({ templateId: `${pluginName}/example-assistant` })
            )
            expect(service['loadedPlugins']).toEqual([])
        }
        if (personal) {
            expect(installationRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    ownerUserId: 'installer-1',
                    scopeKey: 'personal:org-1:installer-1',
                    declaredScope: 'personal'
                })
            )
            expect(knowledgebaseService.create).toHaveBeenCalledWith(
                expect.objectContaining({ workspaceId: 'replacement-workspace', permission: 'private' })
            )
        }
        if (repairsKnowledgebases) {
            expect(claimed.knowledgebaseIds).toEqual([
                'knowledge-1',
                missingMiddle ? 'replacement-knowledge' : 'knowledge-2',
                'knowledge-3'
            ])
            expect(savedKnowledgebaseIds.every((ids) => ids[2] === 'knowledge-3')).toBe(true)
            expect(knowledgebaseService.create).toHaveBeenCalledTimes(missingMiddle ? 1 : 0)
            expect(claimed.resourceRefs?.['knowledgebase:kb-3']).toBe('knowledge-3')
        }
        if (isNew || configured) {
            expect(ensureToolsets.mock.invocationCallOrder[0]).toBeLessThan(
                commandBus.execute.mock.invocationCallOrder[0]
            )
            expect(claimed.resourceRefs?.['toolset:test']).toBe('managed-toolset')
            expect(commandBus.execute).toHaveBeenCalledTimes(1)
            expect(commandBus.execute).toHaveBeenCalledWith(
                expect.objectContaining({
                    workspaceId: configured ? 'workspace-1' : 'replacement-workspace',
                    publish: true
                })
            )
        } else {
            expect(commandBus.execute).not.toHaveBeenCalled()
        }
        if (hasWorkspace) {
            expect(workspaceService.create).not.toHaveBeenCalled()
            expect(existingWorkspace.settings.access.visibility).toBe('organization-shared')
        } else {
            expect(workspaceService.create).toHaveBeenCalledTimes(1)
            expect(workspaceService.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    ownerId: 'installer-1',
                    settings: {
                        access: { visibility: 'private' },
                        system: {
                            kind: 'plugin-app',
                            applicationInstallationId: 'installation-1',
                            pluginName,
                            appName: 'example-app'
                        }
                    }
                })
            )
        }
    })
})
