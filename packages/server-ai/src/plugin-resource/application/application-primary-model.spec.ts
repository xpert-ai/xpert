import { ApplicationKnowledgebasesService } from './application-knowledgebases.service'
import { BadRequestException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { Xpert } from '../../xpert/xpert.entity'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { PluginApplicationSuiteService } from '../application-suite/plugin-application-suite.service'
import {
    AiModelTypeEnum,
    DefaultModelRole,
    LanguagesEnum,
    ModelFeature,
    TXpertTemplate,
    XpertTypeEnum,
    PLUGIN_APPLICATION_INSTALLATION_STATUS,
    RolesEnum,
    TCopilotModel
} from '@xpert-ai/contracts'
import { RequestContext, SYSTEM_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
import { init } from 'i18next'
import { FindCopilotModelsQuery, ResolveDefaultModelQuery } from '../../copilot/queries'
import * as serviceOperation from '../../shared/service-operation'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { ApplicationInstallOptions } from './application-install-options'
import { PluginApplicationService } from './plugin-application.service'
import { ApplicationPrimaryDefaults } from './application-primary-defaults'
import { ApplicationAssistantModelsService } from './application-assistant-models.service'
import { AssistantCapabilityService } from '../../xpert-template/capabilities/assistant-capability.service'
import type { TemplateModelCatalog } from '../../xpert-template/capabilities/template-model-option'
import { RealtimeModelCatalog } from '../../xpert-template/capabilities/realtime-voice.capability'

describe('application primary model selection', () => {
    const input = { pluginName: '@acme/app', appName: 'example', operationId: 'operation' }
    const selected = { copilotId: 'connection', model: 'selected/model', modelType: AiModelTypeEnum.LLM }
    const message = 'Select an available primary model for this application.'

    beforeAll(async () => {
        await init({
            lng: 'en',
            resources: { en: { 'server-ai': { Error: { ApplicationPrimaryModelRequired: message } } } }
        })
    })
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('installer')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ role: { name: RolesEnum.ADMIN } } as never)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
    })
    afterEach(() => jest.restoreAllMocks())

    function fixture(
        configuration: {
            defaultModel?: TCopilotModel
            suite?: boolean
            existing?: boolean
            available?: boolean
            requiredFeatures?: ModelFeature[]
            selectedFeatures?: ModelFeature[]
            workspaceMissing?: boolean
            pendingTemplates?: string[]
            templateFeatures?: Record<string, ModelFeature[]>
            primaryRequired?: boolean
        } = {}
    ) {
        let installation: PluginApplicationInstallation | null = configuration.existing
            ? Object.assign(new PluginApplicationInstallation(), {
                  id: 'installation',
                  tenantId: 'tenant',
                  organizationId: 'organization',
                  pluginName: input.pluginName,
                  appName: input.appName,
                  declaredScope: 'organization',
                  scopeKey: 'organization',
                  status: PLUGIN_APPLICATION_INSTALLATION_STATUS.DEGRADED,
                  workspaceId: 'workspace',
                  xpertId: 'existing-assistant',
                  knowledgebaseIds: []
              })
            : null
        const installationRepo = {
            findOne: jest.fn(async () => installation),
            create: jest.fn((value: Partial<PluginApplicationInstallation>) =>
                Object.assign(new PluginApplicationInstallation(), { id: 'installation' }, value)
            ),
            save: jest.fn(async (value: PluginApplicationInstallation) => (installation = value)),
            update: jest.fn(async () => ({ affected: 1 }))
        }
        const commandBus = { execute: jest.fn().mockResolvedValue({ xpert: { id: 'assistant', slug: 'example' } }) }
        const suite = {
            pendingTemplates: jest.fn().mockResolvedValue(configuration.pendingTemplates ?? ['writer', 'coordinator']),
            validate: jest.fn().mockResolvedValue(undefined),
            ensure: jest.fn().mockResolvedValue({ id: 'assistant', slug: 'example' }),
            healthy: jest.fn().mockResolvedValue(true)
        }
        const queryBus = {
            execute: jest.fn(async (query: FindCopilotModelsQuery | ResolveDefaultModelQuery) => {
                if (query instanceof FindCopilotModelsQuery) {
                    return configuration.available === false
                        ? []
                        : [
                              {
                                  id: 'connection',
                                  providerWithModels: {
                                      models: [
                                          { model: 'first', label: 'First', model_type: AiModelTypeEnum.LLM },
                                          {
                                              model: 'selected/model',
                                              label: 'Selected',
                                              model_type: AiModelTypeEnum.LLM,
                                              features: configuration.selectedFeatures ?? []
                                          }
                                      ]
                                  }
                              }
                          ]
                }
                return query.role === DefaultModelRole.Primary && configuration.defaultModel
                    ? { id: configuration.defaultModel.copilotId, copilotModel: configuration.defaultModel }
                    : null
            })
        }
        const workspaceService = { create: jest.fn().mockResolvedValue({ id: 'workspace' }), delete: jest.fn() }
        const xpertRepo = {
            findOne: jest
                .fn()
                .mockResolvedValue(configuration.existing ? { id: 'existing-assistant', slug: 'existing' } : null),
            exists: jest.fn().mockResolvedValue(true)
        }
        const capabilities = new AssistantCapabilityService(
            { list: () => [] } as never,
            queryBus as never,
            new RealtimeModelCatalog(queryBus as never)
        )
        const templates = {
            getTemplateModelSetup: jest.fn(
                async (id: string, language: LanguagesEnum, catalog?: TemplateModelCatalog) =>
                    capabilities.modelSetup(
                        {
                            id,
                            name: id,
                            title: id,
                            type: XpertTypeEnum.Agent,
                            description: '',
                            category: '',
                            copyright: '',
                            avatar: {},
                            manifest: {
                                schemaVersion: 2,
                                version: '1',
                                execution: {
                                    modelFeatures:
                                        configuration.templateFeatures?.[id] ?? configuration.requiredFeatures ?? []
                                }
                            },
                            export_data: JSON.stringify({
                                team: { agent: { key: 'Main' } },
                                nodes: [{ type: 'agent', key: 'Main', entity: { key: 'Main' } }],
                                connections: []
                            })
                        } satisfies TXpertTemplate,
                        language,
                        catalog
                    )
            )
        }
        const workspaceRepo = {
            findOne: jest.fn().mockResolvedValue(configuration.workspaceMissing ? null : { id: 'workspace' }),
            exists: jest.fn().mockResolvedValue(!configuration.workspaceMissing)
        }
        const assistantModels = new ApplicationAssistantModelsService(
            xpertRepo as never,
            workspaceRepo as never,
            templates as never,
            suite as never,
            queryBus as never
        )
        const service = new PluginApplicationService(
            {} as never,
            { validate: jest.fn(), save: jest.fn() } as never,
            installationRepo as never,
            workspaceRepo as never,
            new ApplicationKnowledgebasesService(installationRepo as never, {} as never),
            xpertRepo as never,
            workspaceService as never,
            { validateName: jest.fn().mockResolvedValue(true) } as never,
            commandBus as never,
            queryBus as never,
            assistantModels,
            [
                {
                    name: input.pluginName,
                    packageName: `${input.pluginName}@1.0.0`,
                    scopeKey: SYSTEM_GLOBAL_SCOPE,
                    instance: {
                        meta: {
                            name: input.pluginName,
                            version: '1.0.0',
                            targetAppMeta: {
                                xpert: {
                                    marketplace: {
                                        contents: [
                                            {
                                                type: 'app',
                                                name: input.appName,
                                                displayName: 'Example',
                                                appConfig: {
                                                    scope: 'organization',
                                                    assistantTemplateKey: 'coordinator',
                                                    workspace: {
                                                        mode: 'dedicated',
                                                        name: 'Workspace',
                                                        sharing: 'private'
                                                    },
                                                    modelRequirements:
                                                        configuration.primaryRequired === false
                                                            ? {}
                                                            : { primary: true },
                                                    ...(configuration.suite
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
                                                        : {})
                                                }
                                            }
                                        ]
                                    }
                                }
                            }
                        }
                    }
                }
            ] as never,
            suite as never
        )
        const toolsets = {
            preflight: jest.fn().mockResolvedValue([]),
            prepare: jest.fn().mockResolvedValue([]),
            ensure: jest.fn(),
            rollback: jest.fn(),
            healthy: jest.fn().mockResolvedValue(true)
        }
        const defaults = {
            resolve: jest.fn().mockResolvedValue({
                binding: configuration.defaultModel ?? null,
                sourceOrganizationId: 'organization'
            })
        }
        const policy = { modelPlanCoverage: jest.fn().mockResolvedValue({ hasMembership: true, included: true }) }
        Object.assign(service, {
            primaryDefaults: new ApplicationPrimaryDefaults(defaults as never, policy as never),
            initializationLocks: { run: async (_key: string, action: () => Promise<unknown>) => action() },
            applicationAccess: { assertMembership: jest.fn(), assertCanInitialize: jest.fn() },
            applicationToolsets: toolsets
        })
        return {
            service,
            defaults,
            policy,
            assistantModels,
            templates,
            capabilities,
            xpertRepo,
            workspaceRepo,
            installationRepo,
            workspaceService,
            commandBus,
            suite,
            queryBus,
            toolsets,
            initialize: (primaryModelId?: string, options?: ApplicationInstallOptions) => {
                const body = { ...input, ...(primaryModelId === undefined ? {} : { primaryModelId }) }
                return service.initialize(body, options)
            }
        }
    }

    it('reads the canonical file-package template during model preflight', async () => {
        const f = fixture()
        const application = await f.service.getDefinition(input.pluginName, input.appName, 'organization')
        await f.assistantModels.preflight({
            ...application,
            pluginName: 'agent-plugin/example',
            templateId: 'agent-plugin/example/coordinator'
        })
        expect(f.templates.getTemplateModelSetup.mock.calls.map(([id]) => id)).toEqual([
            'agent-plugin/example/coordinator'
        ])
    })

    it('resolves the model planner through its explicit Nest dependencies', async () => {
        const f = fixture()
        const module = await Test.createTestingModule({
            providers: [
                ApplicationAssistantModelsService,
                { provide: getRepositoryToken(Xpert), useValue: f.xpertRepo },
                { provide: getRepositoryToken(XpertWorkspace), useValue: f.workspaceRepo },
                { provide: XpertTemplateService, useValue: f.templates },
                { provide: PluginApplicationSuiteService, useValue: f.suite },
                { provide: QueryBus, useValue: f.queryBus }
            ]
        }).compile()
        expect(module.get(ApplicationAssistantModelsService)).toBeInstanceOf(ApplicationAssistantModelsService)
        await module.close()
    })

    it('reads one governed model catalog per suite preflight and refreshes it on the next call', async () => {
        const { service, queryBus, assistantModels } = fixture({ suite: true })
        const application = await service.getDefinition(input.pluginName, input.appName, 'organization')
        const catalogs = () => queryBus.execute.mock.calls.filter(([query]) => query instanceof FindCopilotModelsQuery)
        const first = await assistantModels.preflight(application)
        expect(first.models).toHaveLength(2)
        expect(catalogs()).toHaveLength(1)
        queryBus.execute.mockResolvedValueOnce([])
        expect((await assistantModels.preflight(application)).models).toEqual([])
        expect(catalogs()).toHaveLength(2)
    })

    it('retains the separate subject-scoped application query for a service operation', async () => {
        const { service, queryBus, assistantModels } = fixture({ suite: true })
        const application = await service.getDefinition(input.pluginName, input.appName, 'organization')
        jest.spyOn(serviceOperation, 'currentServiceOperation').mockReturnValue({
            actorId: 'installer',
            subjectId: 'subject',
            tenantId: 'tenant',
            organizationId: 'organization',
            application: input
        })
        const execute = queryBus.execute.getMockImplementation()
        queryBus.execute.mockImplementation(async (query) =>
            query instanceof FindCopilotModelsQuery && query.accessUserId === 'subject' ? [] : execute(query)
        )
        expect((await assistantModels.preflight(application)).models).toEqual([])
        expect(
            queryBus.execute.mock.calls.flatMap(([query]) =>
                query instanceof FindCopilotModelsQuery ? [query.accessUserId] : []
            )
        ).toEqual([undefined, 'subject'])
    })

    it('returns authorized candidates and the configured default independently of catalog order', async () => {
        const { service } = fixture({ defaultModel: selected })
        await expect(service.getDetail(input.pluginName, input.appName)).resolves.toMatchObject({
            preflight: {
                canInitialize: true,
                primaryModelAvailable: true,
                primaryModels: [{ id: 'connection/first' }, { id: 'connection/selected%2Fmodel' }],
                defaultPrimaryModelId: 'connection/selected%2Fmodel'
            }
        })
    })

    it('reports tenant inheritance only to the built-in view and never exposes the internal snapshot', async () => {
        const { service, defaults, policy } = fixture({ defaultModel: selected })
        defaults.resolve.mockResolvedValue({ binding: selected, sourceOrganizationId: null })
        const view = await service.getViewDetail(input.pluginName, input.appName)
        expect(view.primaryDefaultHint).toEqual({ inherited: true })
        expect(view.preflight.defaultPrimaryModelId).toBe('connection/selected%2Fmodel')
        expect(view.preflight).not.toHaveProperty('primaryChoice')
        expect(await service.getDetail(input.pluginName, input.appName)).not.toHaveProperty('primaryDefaultHint')
        expect(policy.modelPlanCoverage).toHaveBeenCalledWith({
            userId: 'installer',
            tenantId: 'tenant',
            organizationId: 'organization',
            copilotId: 'connection',
            copilotModelId: 'selected/model',
            modelType: AiModelTypeEnum.LLM
        })
    })

    it.each([
        { coverage: null, issue: 'defaultAccess' },
        { coverage: { hasMembership: false, included: false }, issue: 'defaultMembership' },
        { coverage: { hasMembership: true, included: false }, issue: 'defaultPlan' }
    ])(
        'rechecks an inherited default on submit before creating any resources ($issue)',
        async ({ coverage, issue }) => {
            const { service, defaults, policy, initialize, installationRepo, workspaceService } = fixture({
                defaultModel: selected
            })
            defaults.resolve.mockResolvedValue({ binding: selected, sourceOrganizationId: null })
            expect(
                (await service.getViewDetail(input.pluginName, input.appName)).preflight.defaultPrimaryModelId
            ).toBeTruthy()
            policy.modelPlanCoverage.mockResolvedValue(coverage)
            await expect(service.initialize({ ...input, primaryModelRole: 'primary' })).rejects.toThrow(message)
            await expect(initialize()).rejects.toThrow(message)
            await expect(initialize('connection/selected%2Fmodel')).rejects.toThrow(message)
            expect(installationRepo.save).not.toHaveBeenCalled()
            expect(workspaceService.create).not.toHaveBeenCalled()
            const view = await service.getViewDetail(input.pluginName, input.appName)
            expect(view.primaryDefaultHint).toEqual({ inherited: true, issue })
            expect(view.preflight).toMatchObject({
                defaultPrimaryModelId: null,
                primaryModels: [{ id: 'connection/first' }]
            })
            await expect(initialize('connection/first')).resolves.toMatchObject({ status: 'ready' })
        }
    )

    it('distinguishes missing and disabled defaults and never guesses by model name alone', async () => {
        const { service, defaults, policy } = fixture()
        const hint = async () => (await service.getViewDetail(input.pluginName, input.appName)).primaryDefaultHint
        expect(await hint()).toEqual({ inherited: false, issue: 'defaultMissing' })
        defaults.resolve.mockResolvedValue({ binding: null, disabled: true, sourceOrganizationId: 'organization' })
        expect(await hint()).toEqual({ inherited: false, issue: 'defaultDisabled' })
        expect(policy.modelPlanCoverage).not.toHaveBeenCalled()
        defaults.resolve.mockResolvedValue({ binding: { ...selected, copilotId: 'other' }, sourceOrganizationId: null })
        expect(await hint()).toEqual({ inherited: true, issue: 'defaultAccess' })
    })

    it('explains an incompatible default without suppressing a compatible alternative', async () => {
        const { service } = fixture({
            defaultModel: { ...selected, model: 'first' },
            requiredFeatures: [ModelFeature.TOOL_CALL],
            selectedFeatures: [ModelFeature.MULTI_TOOL_CALL]
        })
        expect(await service.getViewDetail(input.pluginName, input.appName)).toMatchObject({
            primaryDefaultHint: { inherited: false, issue: 'defaultCapability' },
            preflight: { defaultPrimaryModelId: null, primaryModels: [{ id: 'connection/selected%2Fmodel' }] }
        })
    })

    it('leaves the choice empty when candidates exist without a governed default', async () => {
        const { service } = fixture()
        await expect(service.getDetail(input.pluginName, input.appName)).resolves.toMatchObject({
            preflight: {
                canInitialize: true,
                primaryModelAvailable: true,
                defaultPrimaryModelId: null
            }
        })
    })

    it.each([false, true])(
        'passes the explicit authorized selection to a new Assistant (suite=%s)',
        async (isSuite) => {
            const { initialize, commandBus, suite } = fixture({ suite: isSuite })
            await expect(initialize('connection/selected%2Fmodel')).resolves.toMatchObject({ status: 'ready' })
            if (isSuite) {
                expect(suite.ensure).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'workspace', {
                    primaryModel: selected
                })
            } else {
                expect(commandBus.execute).toHaveBeenCalledWith(
                    expect.objectContaining({
                        basic: expect.objectContaining({ copilotModel: selected })
                    })
                )
            }
        }
    )

    it('inherits the primary role without pinning a model when no selection is made', async () => {
        const { initialize, commandBus } = fixture({ defaultModel: selected })
        await expect(initialize()).resolves.toMatchObject({ status: 'ready' })

        const { basic } = commandBus.execute.mock.calls[0][0]
        expect(basic.defaultModelRole).toBe(DefaultModelRole.Primary)
        expect(basic.copilotModel).toBeUndefined()
    })

    it('pins the current default and preserves its options when explicitly selected', async () => {
        const defaultModel = { ...selected, options: { temperature: 0.4, maxRetries: 2 } }
        const { initialize, commandBus } = fixture({ defaultModel })
        await expect(initialize('connection/selected%2Fmodel')).resolves.toMatchObject({ status: 'ready' })

        const { basic } = commandBus.execute.mock.calls[0][0]
        expect(basic.copilotModel).toEqual(defaultModel)
        expect(basic.defaultModelRole).toBeUndefined()
    })

    it.each([
        { id: undefined, defaultModel: undefined },
        { id: undefined, defaultModel: { ...selected, model: 'unavailable' } },
        { id: 'foreign/selected%2Fmodel', defaultModel: selected },
        { id: 'connection/unavailable', defaultModel: selected },
        { id: undefined, defaultModel: selected, available: false }
    ])('rejects a missing or unauthorized model before creating any application resources: %s', async (scenario) => {
        const { initialize, installationRepo, workspaceService, commandBus, suite, toolsets } = fixture(scenario)
        const attempt = initialize(scenario.id)
        await expect(attempt).rejects.toBeInstanceOf(BadRequestException)
        await expect(attempt).rejects.toThrow(message)
        expect(installationRepo.create).not.toHaveBeenCalled()
        expect(installationRepo.save).not.toHaveBeenCalled()
        expect(installationRepo.update).not.toHaveBeenCalled()
        expect(toolsets.prepare).not.toHaveBeenCalled()
        expect(workspaceService.create).not.toHaveBeenCalled()
        expect(commandBus.execute).not.toHaveBeenCalled()
        expect(suite.ensure).not.toHaveBeenCalled()
    })

    it('excludes incompatible models and an incompatible organization default using template requirements', async () => {
        const { service, initialize, workspaceService } = fixture({
            defaultModel: { ...selected, model: 'first' },
            requiredFeatures: [ModelFeature.TOOL_CALL],
            selectedFeatures: [ModelFeature.MULTI_TOOL_CALL]
        })
        await expect(service.getDetail(input.pluginName, input.appName)).resolves.toMatchObject({
            preflight: {
                primaryModels: [{ id: 'connection/selected%2Fmodel' }],
                defaultPrimaryModelId: null
            }
        })
        await expect(initialize('connection/first')).rejects.toThrow(message)
        expect(workspaceService.create).not.toHaveBeenCalled()
        await expect(initialize('connection/selected%2Fmodel')).resolves.toMatchObject({ status: 'ready' })
    })

    it('blocks suites without a common compatible model before creating resources', async () => {
        const { service, initialize, workspaceService } = fixture({
            suite: true,
            templateFeatures: {
                '@acme/app:writer': [ModelFeature.TOOL_CALL],
                '@acme/app:coordinator': [ModelFeature.VISION]
            },
            selectedFeatures: [ModelFeature.TOOL_CALL]
        })
        await expect(service.getDetail(input.pluginName, input.appName)).resolves.toMatchObject({
            preflight: { canInitialize: false, reason: 'primary_model_required', primaryModels: [] }
        })
        await expect(initialize('connection/selected%2Fmodel')).rejects.toThrow(message)
        expect(workspaceService.create).not.toHaveBeenCalled()
    })

    it('constrains a partial suite only by the templates still needing creation', async () => {
        const { service, initialize, suite } = fixture({
            suite: true,
            existing: true,
            pendingTemplates: ['writer'],
            templateFeatures: {
                '@acme/app:writer': [ModelFeature.TOOL_CALL],
                '@acme/app:coordinator': [ModelFeature.VISION]
            },
            selectedFeatures: [ModelFeature.MULTI_TOOL_CALL]
        })
        await expect(service.getDetail(input.pluginName, input.appName)).resolves.toMatchObject({
            preflight: { canInitialize: true, primaryModels: [{ id: 'connection/selected%2Fmodel' }] }
        })
        await expect(initialize('connection/selected%2Fmodel')).resolves.toMatchObject({ status: 'ready' })
        expect(suite.ensure).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'workspace', {
            primaryModel: selected
        })
    })

    it('repairs a complete suite without requiring another model selection', async () => {
        const { service, initialize, queryBus, suite } = fixture({
            suite: true,
            existing: true,
            pendingTemplates: [],
            available: false
        })
        await expect(service.getDetail(input.pluginName, input.appName)).resolves.toMatchObject({
            preflight: { canInitialize: true, modelRequirements: { primary: false } }
        })
        await expect(initialize('stale/model')).resolves.toMatchObject({ status: 'ready' })
        expect(queryBus.execute).not.toHaveBeenCalled()
        expect(suite.ensure).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'workspace', {})
    })

    it('keeps the trusted host model binding authoritative', async () => {
        const primaryModel = { ...selected, options: { temperature: 0.2 } }
        const { initialize, commandBus } = fixture()
        await initialize('connection/first', { primaryModel })
        expect(commandBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                basic: expect.objectContaining({ copilotModel: primaryModel })
            })
        )
    })

    it('preserves trusted host bindings when the application has no primary requirement', async () => {
        const primaryModel = { ...selected, options: { temperature: 0.2 } }
        const { initialize, commandBus, queryBus } = fixture({ primaryRequired: false })
        await expect(initialize(undefined, { primaryModel })).resolves.toMatchObject({ status: 'ready' })
        expect(commandBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({ basic: expect.objectContaining({ copilotModel: primaryModel }) })
        )
        expect(queryBus.execute).not.toHaveBeenCalled()
    })

    it('does not rewrite an existing Assistant when repairing other application resources', async () => {
        const { initialize, commandBus } = fixture({ existing: true })
        await expect(initialize('connection/selected%2Fmodel')).resolves.toMatchObject({
            status: 'ready',
            xpertId: 'existing-assistant'
        })
        expect(commandBus.execute).not.toHaveBeenCalled()
    })

    it.each(
        [true, false].flatMap((available) =>
            [undefined, 'connection/stale-model'].map((primaryModelId) => ({ available, primaryModelId }))
        )
    )(
        'repairs an existing Assistant without resolving an unused model selection: %j',
        async ({ available, primaryModelId }) => {
            const { service, initialize, commandBus, queryBus } = fixture({ existing: true, available })
            await expect(service.getDetail(input.pluginName, input.appName)).resolves.toMatchObject({
                preflight: { canInitialize: true, primaryModels: [], modelRequirements: { primary: false } }
            })
            await expect(initialize(primaryModelId)).resolves.toMatchObject({
                status: 'ready',
                xpertId: 'existing-assistant'
            })
            expect(commandBus.execute).not.toHaveBeenCalled()
            expect(queryBus.execute).not.toHaveBeenCalled()
        }
    )

    it('presents a missing workspace with an interrupted release as pending', async () => {
        const f = fixture({ existing: true, workspaceMissing: true, primaryRequired: false })
        const stale = await f.installationRepo.findOne()
        f.xpertRepo.findOne.mockResolvedValue(null)
        Object.assign(stale, {
            updateRelease: {
                operationId: '6d3b8669-b21e-4c54-9fc9-452a0116dc10',
                status: 'running',
                updatedAt: '2026-10-01T00:00:00.000Z',
                receipt: null,
                errorCode: null
            }
        })
        const detail = await f.service.getDetail(input.pluginName, input.appName)
        expect(detail.status.status).toBe('not_installed')
    })

    it.each(['ready', 'initializing'] as const)(
        'presents a %s installation with a deleted workspace as pending without persisting degradation',
        async (status) => {
            const f = fixture({ existing: true, workspaceMissing: true, primaryRequired: false })
            Object.assign(await f.installationRepo.findOne(), { status })
            f.xpertRepo.exists.mockResolvedValue(false)
            f.xpertRepo.findOne.mockResolvedValue(null)
            const detail = await f.service.getDetail(input.pluginName, input.appName)
            expect(detail.status.status).toBe('not_installed')
            expect(detail.status).not.toHaveProperty('workspaceId')
            expect(detail.status).not.toHaveProperty('xpertId')
            expect(f.installationRepo.update).not.toHaveBeenCalled()
        }
    )

    it('returns a fresh setup for a legacy deleted workspace without writing or probing the old assistant', async () => {
        const { service, installationRepo } = fixture({ existing: true, workspaceMissing: true })
        const canUpdate = jest.fn().mockRejectedValue(new Error('stale assistant'))
        Object.assign(service, { applicationUpdates: { canUpdate } })
        const detail = await service.getDetail(input.pluginName, input.appName)
        expect(detail.status).toEqual({
            appId: '@acme/app:example',
            installationScope: 'organization',
            initializationAccess: 'allowed',
            status: 'not_installed'
        })
        expect(detail.canUpdate).toBe(false)
        expect(detail.preflight.modelRequirements.primary).toBe(true)
        expect(canUpdate).not.toHaveBeenCalled()
        expect(installationRepo.update).not.toHaveBeenCalled()
        expect(installationRepo.save).not.toHaveBeenCalled()
    })

    it('requires a model before replacing a missing workspace whose old Assistant cannot be reused', async () => {
        const { initialize, workspaceService } = fixture({ existing: true, workspaceMissing: true })
        await expect(initialize()).rejects.toThrow(message)
        expect(workspaceService.create).not.toHaveBeenCalled()
    })

    it('rejects an incompatible trusted host model before resource creation', async () => {
        const { initialize, workspaceService, toolsets } = fixture({
            requiredFeatures: [ModelFeature.TOOL_CALL],
            selectedFeatures: [ModelFeature.TOOL_CALL]
        })
        await expect(initialize(undefined, { primaryModel: { ...selected, model: 'first' } })).rejects.toThrow(message)
        expect(workspaceService.create).not.toHaveBeenCalled()
        expect(toolsets.prepare).not.toHaveBeenCalled()
    })

    it('returns a healthy ready installation on retry without validating models again', async () => {
        const { initialize, queryBus } = fixture({ existing: true })
        await initialize('connection/selected%2Fmodel')
        queryBus.execute.mockClear()
        await expect(initialize()).resolves.toMatchObject({ status: 'ready', xpertId: 'existing-assistant' })
        expect(queryBus.execute).not.toHaveBeenCalled()
    })
})
