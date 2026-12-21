import { ApplicationKnowledgebasesService } from './application-knowledgebases.service'
import { KnowledgebaseApplicationService } from '../../knowledgebase/management/knowledgebase-application.service'
import { AIPermissionsEnum, AiModelTypeEnum, RolesEnum, TCopilotModel } from '@xpert-ai/contracts'
import { RequestContext, SYSTEM_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
import { ConflictException } from '@nestjs/common'
import { ApplicationAssistantModelsService } from './application-assistant-models.service'
import { PluginApplicationService } from './plugin-application.service'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { PluginTemplateInstallCommand } from '../commands/install-template.command'
import { XpertPublishCommand } from '../../xpert/commands/publish.command'
import { FindCopilotModelsQuery } from '../../copilot/queries'
import { Xpert } from '../../xpert/xpert.entity'
import { createSpeechModelRepairDraft } from '../../xpert/publication/speech-model-repair'

const model: TCopilotModel = {
    copilotId: 'speech-provider',
    model: 'speech/model',
    modelType: AiModelTypeEnum.SPEECH2TEXT
}
const input = {
    pluginName: '@acme/meetings',
    appName: 'meetings',
    operationId: 'op',
    speechToTextModelId: 'speech-provider/speech%2Fmodel'
}

function fixture(existing = false, requireIntegration = false, prepend = false, optional = false, withRoles = false) {
    let installation: PluginApplicationInstallation | null = existing
        ? Object.assign(new PluginApplicationInstallation(), {
              id: 'install',
              pluginName: input.pluginName,
              appName: input.appName,
              status: 'ready',
              declaredScope: 'organization',
              scopeKey: 'org',
              tenantId: 'tenant',
              organizationId: 'org',
              workspaceId: 'workspace',
              xpertId: 'assistant'
          })
        : null
    const assistant = Object.assign(new Xpert(), {
        id: 'assistant',
        slug: 'meetings',
        tenantId: 'tenant',
        organizationId: 'org',
        workspaceId: 'workspace',
        version: '1',
        publishAt: new Date(),
        features: {},
        graph: { nodes: [], connections: [] }
    })
    const knowledgebaseRepo = { findOne: jest.fn(), exists: jest.fn().mockResolvedValue(true), save: jest.fn() }
    const knowledgebaseService = { create: jest.fn(), prepareApplicationParser: jest.fn() }
    const resources = new KnowledgebaseApplicationService(knowledgebaseRepo as never, knowledgebaseService as never)
    const installationRepo = {
        target: PluginApplicationInstallation,
        manager: {
            transaction: jest.fn(async (work) =>
                work({
                    getRepository: (entity: unknown) =>
                        entity === PluginApplicationInstallation ? installationRepo : knowledgebaseRepo
                })
            )
        },
        findOne: jest.fn(async () => installation),
        create: jest.fn((value) => Object.assign(new PluginApplicationInstallation(), { id: 'install' }, value)),
        save: jest.fn(async (value: PluginApplicationInstallation) => {
            installation = value
            return value
        }),
        update: jest.fn(async (_where, value) => {
            Object.assign(installation, value)
            return { affected: 1 }
        })
    }
    const queryBus = {
        execute: jest.fn(async (query) =>
            query instanceof FindCopilotModelsQuery
                ? [
                      {
                          id: model.copilotId,
                          providerWithModels: {
                              provider: 'speech',
                              models: [{ model: model.model, label: 'Speech', model_type: AiModelTypeEnum.SPEECH2TEXT }]
                          }
                      }
                  ]
                : null
        )
    }
    const xperts = {
        validateName: jest.fn(async () => true),
        assertCanAuthorById: jest.fn(async () => undefined),
        findOne: jest.fn(async () => assistant)
    }
    const commandBus = {
        execute: jest.fn(async (command) => {
            if (command instanceof PluginTemplateInstallCommand) {
                assistant.features = {
                    ...assistant.features,
                    speechToText: { enabled: true, copilotModel: command.basic.speechToTextModel }
                }
                return { xpert: assistant }
            }
            if (command instanceof XpertPublishCommand) {
                assistant.features = createSpeechModelRepairDraft(assistant, command.speechToTextModel).team.features
                return assistant
            }
            throw new Error('Unexpected command')
        })
    }
    const workspaceService = { create: jest.fn(async () => ({ id: 'workspace' })), delete: jest.fn() }
    const service = new PluginApplicationService(
        {} as never,
        { validate: jest.fn(), save: jest.fn() } as never,
        installationRepo as never,
        {
            findOne: jest.fn(async () => ({ id: 'workspace' })),
            exists: jest.fn(async () => true)
        } as never,
        new ApplicationKnowledgebasesService(installationRepo as never, resources),
        { findOne: jest.fn(async () => assistant), exists: jest.fn(async () => true) } as never,
        workspaceService as never,
        xperts as never,
        commandBus as never,
        queryBus as never,
        {} as never,
        [
            {
                name: input.pluginName,
                packageName: input.pluginName,
                scopeKey: SYSTEM_GLOBAL_SCOPE,
                instance: {
                    meta: {
                        name: input.pluginName,
                        version: '1',
                        targetAppMeta: {
                            xpert: {
                                marketplace: {
                                    contents: [
                                        {
                                            type: 'app',
                                            name: input.appName,
                                            ...(withRoles ? { appRoles: [{ key: 'review' }] } : {}),
                                            appConfig: {
                                                scope: 'organization',
                                                assistantTemplateKey: 'meetings',
                                                workspace: { mode: 'dedicated', name: 'Meetings' },
                                                ...(requireIntegration
                                                    ? {
                                                          knowledgebases: [
                                                              ...(prepend
                                                                  ? [
                                                                        {
                                                                            key: 'incoming',
                                                                            name: 'Incoming',
                                                                            permission: 'private'
                                                                        }
                                                                    ]
                                                                  : []),
                                                              {
                                                                  key: 'docs',
                                                                  name: 'Documents',
                                                                  permission: 'private',
                                                                  documentTransformers: { pdf: 'ocr' }
                                                              }
                                                          ],
                                                          systemIntegrations: [
                                                              {
                                                                  kind: 'document-transformer',
                                                                  key: 'ocr',
                                                                  label: 'Reader',
                                                                  optional,
                                                                  providesImageText: true
                                                              }
                                                          ]
                                                      }
                                                    : {}),
                                                modelRequirements: { speechToText: true }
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
    Object.assign(service, {
        assistantModels: new ApplicationAssistantModelsService(
            service['xpertRepo'],
            service['workspaceRepo'],
            {} as never,
            {} as never,
            queryBus as never
        ),
        initializationLocks: { run: async (_key: string, action: () => Promise<unknown>) => action() },
        applicationAccess: {
            assertMembership: jest.fn().mockResolvedValue(undefined),
            assertCanInitialize: jest.fn().mockResolvedValue(undefined)
        },
        applicationToolsets: {
            preflight: jest.fn(async () => []),
            prepare: jest.fn(async () => []),
            ensure: jest.fn(),
            rollback: jest.fn(async () => undefined),
            healthy: jest.fn(async () => true)
        }
    })
    function registerLibrary(row: { id: string; parserConfig: object }) {
        knowledgebaseRepo.findOne.mockImplementation(async ({ where }) => (where.id === row.id ? row : null))
        knowledgebaseRepo.save.mockImplementation(async ({ parserConfig }) => Object.assign(row, { parserConfig }))
        knowledgebaseService.prepareApplicationParser.mockImplementation(async (id, parserConfig) => ({
            id,
            parserConfig,
            previous: row.parserConfig
        }))
    }
    return {
        service,
        queryBus,
        commandBus,
        xperts,
        assistant,
        installationRepo,
        workspaceService,
        knowledgebaseRepo,
        knowledgebaseService,
        registerLibrary
    }
}

describe('Application speech model initialization and repair', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('author')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            role: {
                name: RolesEnum.ADMIN,
                rolePermissions: [{ permission: AIPermissionsEnum.APPLICATION_INSTALL, enabled: true }]
            }
        } as never)
    })
    afterEach(() => jest.restoreAllMocks())

    const replacement = {
        kind: 'document-transformer' as const,
        transformerType: 'newParser',
        transformerIntegration: 'newIntegration'
    }
    async function prepareRepair(prepend: boolean, optional = false, withRoles = false) {
        const f = fixture(true, true, prepend, optional, withRoles)
        const receipt = await f.installationRepo.findOne()
        Object.assign(receipt, {
            knowledgebaseIds: ['original'],
            resourceRefs: {
                'knowledgebase:docs': 'original',
                'system-integration:ocr:transformer': 'oldParser',
                'system-integration:ocr:integration': 'oldIntegration'
            }
        })
        const row = {
            id: 'original',
            parserConfig: {
                parsers: { pdf: { transformerType: 'oldParser', transformerIntegration: 'oldIntegration' } }
            }
        }
        f.registerLibrary(row)
        f.knowledgebaseService.create.mockResolvedValue({ id: 'incomingId' })
        Object.assign(f.service, {
            systemIntegrations: {
                preflight: jest.fn().mockResolvedValue([
                    {
                        kind: replacement.kind,
                        key: 'ocr',
                        label: 'Reader',
                        optional: false,
                        options: [{ ...replacement, provider: 'provider', name: 'Reader' }]
                    }
                ]),
                health: jest.fn().mockResolvedValueOnce({ key: 'ocr', code: 'system_integration_unavailable' })
            }
        })
        return { ...f, receipt, row }
    }

    it('keeps separate managed libraries when the next version prepends a new declaration', async () => {
        const f = await prepareRepair(true)
        await expect(
            f.service.initialize({ ...input, systemIntegrations: { ocr: replacement } })
        ).resolves.toMatchObject({ status: 'ready' })
        expect((await f.service.getDetail(input.pluginName, input.appName)).status.status).toBe('ready')
        expect((await f.installationRepo.findOne()).knowledgebaseIds).toEqual(['incomingId', 'original'])
    })

    it('commits a repaired parser through the appointment transaction when both are selected', async () => {
        const f = await prepareRepair(false, false, true)
        const roleAssignments = { 'assistant:primary': { roleKey: 'review', appointmentId: null } }
        const save = jest.fn(async (_resolved, row, _roles, _initialize, _sharing, beforeReady) => {
            expect(f.knowledgebaseRepo.save).not.toHaveBeenCalled()
            await beforeReady({ getRepository: () => f.knowledgebaseRepo })
            await f.installationRepo.save(row)
        })
        Object.assign(f.service, { appointments: { save } })
        await expect(
            f.service.initialize({
                ...input,
                roleAssignments,
                systemIntegrations: { ocr: replacement }
            })
        ).resolves.toMatchObject({ status: 'ready' })
        expect(save).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ status: 'ready' }),
            roleAssignments,
            true,
            undefined,
            expect.any(Function)
        )
        expect(f.installationRepo.manager.transaction).not.toHaveBeenCalled()
        expect(f.row.parserConfig.parsers.pdf.transformerIntegration).toBe(replacement.transformerIntegration)
    })

    it('keeps the previous parser when an unrelated draft prevents the later publish', async () => {
        const f = await prepareRepair(false)
        f.assistant.draft = { team: { title: 'Unreviewed changes' }, nodes: [], connections: [] }
        await expect(f.service.initialize({ ...input, systemIntegrations: { ocr: replacement } })).rejects.toThrow(
            ConflictException
        )
        expect(f.receipt.resourceRefs['system-integration:ocr:integration']).toBe('oldIntegration')
        expect(f.row.parserConfig.parsers.pdf.transformerIntegration).toBe('oldIntegration')
    })

    it('aborts the repair if another editor changed the parser before finalization', async () => {
        const f = await prepareRepair(false)
        const publish = f.commandBus.execute.getMockImplementation()
        f.commandBus.execute.mockImplementationOnce(async (command) => {
            f.row.parserConfig = { parsers: { pdf: { transformerType: 'other', transformerIntegration: 'edited' } } }
            return publish(command)
        })
        await expect(f.service.initialize({ ...input, systemIntegrations: { ocr: replacement } })).rejects.toThrow(
            ConflictException
        )
        expect(f.knowledgebaseRepo.save).not.toHaveBeenCalled()
        expect(f.row.parserConfig.parsers.pdf.transformerIntegration).toBe('edited')
        expect(f.receipt.resourceRefs['system-integration:ocr:integration']).toBe('oldIntegration')
    })

    it('rechecks the parser under the scoped write lock after validation', async () => {
        const f = await prepareRepair(false)
        f.knowledgebaseService.prepareApplicationParser.mockImplementationOnce(async (id, parserConfig) => {
            const previous = f.row.parserConfig
            f.row.parserConfig = { parsers: { pdf: { transformerType: 'other', transformerIntegration: 'edited' } } }
            return { id, parserConfig, previous }
        })
        await expect(f.service.initialize({ ...input, systemIntegrations: { ocr: replacement } })).rejects.toThrow(
            ConflictException
        )
        expect(f.knowledgebaseRepo.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 'original', tenantId: 'tenant', organizationId: 'org', workspaceId: 'workspace' },
                lock: { mode: 'pessimistic_write' }
            })
        )
        expect(f.knowledgebaseRepo.save).not.toHaveBeenCalled()
        expect(f.row.parserConfig.parsers.pdf.transformerIntegration).toBe('edited')
        expect(f.receipt.resourceRefs['system-integration:ocr:integration']).toBe('oldIntegration')
    })

    it('does not leave an unavailable optional binding active while erasing its receipt', async () => {
        const f = await prepareRepair(false, true)
        Object.assign(f.service, {
            systemIntegrations: {
                health: jest.fn(),
                preflight: jest
                    .fn()
                    .mockResolvedValue([
                        { kind: replacement.kind, key: 'ocr', label: 'Reader', optional: true, options: [] }
                    ])
            }
        })
        const before = await f.service.getDetail(input.pluginName, input.appName)
        expect(before.application.config.systemIntegrations[0].optional).toBe(true)
        expect(before.status.errorCode).toBe('speech_to_text_model_missing')
        await expect(f.service.initialize(input)).resolves.toMatchObject({ status: 'ready' })
        expect((await f.installationRepo.findOne()).resourceRefs['system-integration:ocr:integration']).toBeUndefined()
        expect((await f.service.getDetail(input.pluginName, input.appName)).status.status).toBe('ready')
        expect(f.row.parserConfig.parsers.pdf?.transformerIntegration).not.toBe('oldIntegration')
    })

    it('blocks missing, forged and revoked integrations and repairs the original installation', async () => {
        const f = fixture(false, true)
        const selection = {
            kind: 'document-transformer' as const,
            transformerType: 'parser',
            transformerIntegration: '11111111-1111-4111-8111-111111111111'
        }
        const requirement = {
            kind: selection.kind,
            key: 'ocr',
            label: 'Reader',
            optional: false,
            options: [{ ...selection, provider: 'provider', name: 'Reader' }]
        }
        const systemIntegrations = {
            preflight: jest.fn().mockResolvedValue([{ ...requirement, options: [] }]),
            health: jest.fn()
        }
        const row = {
            id: 'library',
            parserConfig: {
                parsers: {
                    pdf: { transformerType: 'parser', transformerIntegration: selection.transformerIntegration }
                }
            }
        }
        const { knowledgebaseService, knowledgebaseRepo } = f
        f.registerLibrary(row)
        knowledgebaseService.create.mockResolvedValue(row)
        Object.assign(f.service, { systemIntegrations })
        expect((await f.service.getDetail(input.pluginName, input.appName)).preflight).toMatchObject({
            canInitialize: false,
            reason: 'system_integration_required'
        })
        await expect(f.service.initialize(input)).rejects.toMatchObject({
            response: { code: 'system_integration_required', key: 'ocr' }
        })
        systemIntegrations.preflight.mockResolvedValue([requirement])
        await expect(f.service.initialize(input)).rejects.toMatchObject({
            response: { code: 'system_integration_required', key: 'ocr' }
        })
        await expect(
            f.service.initialize({ ...input, systemIntegrations: { ocr: { ...selection, transformerType: 'other' } } })
        ).rejects.toMatchObject({ response: { code: 'system_integration_unavailable', key: 'ocr' } })
        expect(f.workspaceService.create).not.toHaveBeenCalled()
        await expect(f.service.initialize({ ...input, systemIntegrations: { ocr: selection } })).resolves.toMatchObject(
            { status: 'ready' }
        )
        expect((await f.installationRepo.findOne()).resourceRefs).toMatchObject({
            'knowledgebase:docs': 'library',
            'system-integration:ocr:integration': selection.transformerIntegration,
            'system-integration:ocr:transformer': 'parser'
        })
        await expect(
            f.service.initialize({ ...input, systemIntegrations: { unknown: selection } })
        ).rejects.toMatchObject({
            response: { code: 'system_integration_unavailable', key: 'unknown' }
        })
        expect(knowledgebaseService.create).toHaveBeenCalledWith(
            expect.objectContaining({ parserConfig: expect.objectContaining(row.parserConfig) })
        )
        row.parserConfig.parsers.pdf.transformerType = 'drifted'
        systemIntegrations.health.mockResolvedValueOnce({ key: 'ocr', code: 'system_integration_unavailable' })
        expect((await f.service.getDetail(input.pluginName, input.appName)).status).toMatchObject({
            status: 'degraded',
            errorCode: 'system_integration_unavailable'
        })
        systemIntegrations.preflight.mockResolvedValue([{ ...requirement, selected: selection }])
        await expect(f.service.initialize(input)).resolves.toMatchObject({ status: 'ready', xpertId: 'assistant' })
        expect(knowledgebaseService.create).toHaveBeenCalledTimes(1)
        expect(knowledgebaseService.prepareApplicationParser).toHaveBeenCalledWith(
            'library',
            expect.objectContaining({
                parsers: {
                    pdf: { transformerType: 'parser', transformerIntegration: selection.transformerIntegration }
                }
            })
        )
        expect(knowledgebaseRepo.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'library' }))
        expect(f.workspaceService.create).toHaveBeenCalledTimes(1)
    })

    it('lists speech models and binds the validated choice before the template is published', async () => {
        const f = fixture()
        const detail = await f.service.getDetail(input.pluginName, input.appName)
        expect(detail.preflight).toMatchObject({
            canInitialize: true,
            speechToTextModels: [{ id: input.speechToTextModelId }]
        })
        expect(f.queryBus.execute).toHaveBeenCalledWith(new FindCopilotModelsQuery(AiModelTypeEnum.SPEECH2TEXT))
        await expect(f.service.initialize(input)).resolves.toMatchObject({ status: 'ready', xpertId: 'assistant' })
        expect(f.commandBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                basic: expect.objectContaining({ speechToTextModel: model }),
                publish: true
            })
        )
    })

    it('blocks activation without available speech models before allocating resources', async () => {
        const f = fixture()
        f.queryBus.execute.mockResolvedValue([])
        expect((await f.service.getDetail(input.pluginName, input.appName)).preflight).toMatchObject({
            canInitialize: false,
            reason: 'speech_to_text_model_required',
            speechToTextModels: []
        })
        await expect(f.service.initialize(input)).rejects.toThrow()
        expect(f.workspaceService.create).not.toHaveBeenCalled()
        expect(f.commandBus.execute).not.toHaveBeenCalled()
    })

    it.each([undefined, 'other-org/model', 'speech-provider/unknown'])(
        'rejects an unselected or unauthorized model: %s',
        async (id) => {
            const f = fixture()
            await expect(f.service.initialize({ ...input, speechToTextModelId: id })).rejects.toThrow()
            expect(f.installationRepo.save).not.toHaveBeenCalled()
            expect(f.commandBus.execute).not.toHaveBeenCalled()
        }
    )

    it('rejects a chat model returned by a provider instead of a speech model', async () => {
        const f = fixture()
        f.queryBus.execute.mockResolvedValue([
            {
                id: model.copilotId,
                providerWithModels: {
                    provider: 'speech',
                    models: [{ model: model.model, label: 'Chat', model_type: AiModelTypeEnum.LLM }]
                }
            }
        ])
        await expect(f.service.initialize(input)).rejects.toThrow()
        expect(f.workspaceService.create).not.toHaveBeenCalled()
        expect(f.commandBus.execute).not.toHaveBeenCalled()
    })

    it('detects a legacy ready installation with no speech model and repairs the same Assistant', async () => {
        const f = fixture(true)
        expect((await f.service.getDetail(input.pluginName, input.appName)).status).toMatchObject({
            status: 'degraded',
            errorCode: 'speech_to_text_model_missing',
            xpertId: 'assistant'
        })
        await expect(f.service.initialize(input)).resolves.toMatchObject({ status: 'ready', xpertId: 'assistant' })
        expect(f.workspaceService.create).not.toHaveBeenCalled()
        expect(f.commandBus.execute).toHaveBeenCalledWith(XpertPublishCommand.repairSpeechModel('assistant', model))
        expect(f.assistant.features.speechToText.copilotModel).toEqual(model)
    })

    it('does not publish unrelated existing drafts during repair', async () => {
        const f = fixture(true)
        f.assistant.draft = { team: { title: 'Unreviewed changes' }, nodes: [], connections: [] }
        await expect(f.service.initialize(input)).rejects.toThrow(ConflictException)
        expect(f.assistant.draft.team.title).toBe('Unreviewed changes')
    })

    it('leaves a healthy installation and its selected model unchanged on idempotent retry', async () => {
        const f = fixture(true)
        f.assistant.features = { ...f.assistant.features, speechToText: { enabled: true, copilotModel: model } }
        await expect(f.service.initialize({ ...input, speechToTextModelId: 'other/model' })).resolves.toMatchObject({
            status: 'ready'
        })
        expect(f.queryBus.execute).not.toHaveBeenCalled()
        expect(f.commandBus.execute).not.toHaveBeenCalled()
    })
})
