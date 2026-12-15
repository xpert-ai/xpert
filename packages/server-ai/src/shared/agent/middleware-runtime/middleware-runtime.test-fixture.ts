import { CommandBus } from '@nestjs/cqrs'
import { unknownExecutionControl } from '@xpert-ai/contracts'
import { PublishedXpertAccessService } from '../../../xpert/published-access/index'
import { GetAccessiblePublishedXpertQuery } from '../../../xpert/published-agent/get-accessible-published-xpert.query'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { AgentRuntimeRegistry, BUILTIN_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
import { AgentInvocationRuntime } from '../../../agent-invocation/invocation-runtime'
import { MemoryInvocationStore } from '../../../agent-invocation/invocation-test-store'
import { AssistantTaskRuntimeStrategy } from '../../../agent-invocation/assistant-task-adapter'
import { ParameterRule, XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import { FakeStreamingChatModel } from '@langchain/core/utils/testing'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
    ActorTokenRuntimeFactoryCapability,
    ConnectorRuntimeFactoryCapability,
    KnowledgeDocumentVisualAssetsRuntimeFactoryCapability,
    AssistantTaskRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    KnowledgebaseDocumentsRuntimeCapability,
    KnowledgebaseProvisioningRuntimeCapability,
    ProjectAccessRuntimeCapability,
    ProjectProvisioningRuntimeCapability,
    KnowledgebaseRuntimeCapability,
    RequestContext
} from '@xpert-ai/plugin-sdk'
import i18next from 'i18next'
import { AIModelGetProviderQuery } from '../../../ai-model/queries/get-provider.query'
import { GetCopilotProviderModelQuery } from '../../../copilot-provider/queries/get-model.query'
import { CopilotCheckLimitCommand } from '../../../copilot-user/commands/check-limit.command'
import { CopilotTokenRecordCommand } from '../../../copilot-user/commands/token-record.command'
import { CopilotGetOneQuery } from '../../../copilot/queries/get-one.query'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands/upsert.command'
import { XpertAgentExecutionOneQuery } from '../../../xpert-agent-execution/queries/get-one.query'
import { FindXpertQuery } from '../../../xpert/queries/get-one.query'
import { CollaborationService } from '../../../collaboration/collaboration.service'
import { CopilotService } from '../../../copilot/copilot.service'
import { applicationMetrics } from '../../../metrics'
import { VolumeHandle, type VolumeScope } from '../../volume/volume'
import { WorkspaceFilesRuntimeCapabilityService } from '../../runtime/workspace-files-runtime-capability.service'
import { ActorTokenRuntimeService } from '../../../actor-token/actor-token-runtime.service'
import { AssistantTaskRuntimeService } from '../../../xpert-agent-execution/runtime/assistant-task-runtime.service'
import { FileRuntimeService } from '../../../file-understanding/runtime/file-runtime.service'
import { KnowledgebaseRuntimeService } from '../../../knowledgebase/runtime/knowledgebase-runtime.service'
import type { KnowledgebaseCatalogService } from '../../../knowledgebase/catalog/knowledgebase-catalog.service'
import { KnowledgebaseDocumentsRuntimeService } from '../../../knowledgebase/runtime/knowledgebase-documents-runtime.service'
import { KnowledgebaseProvisioningRuntimeService } from '../../../knowledgebase/runtime/knowledgebase-provisioning-runtime.service'
import {
    ResolveAssistantFileAccessCommand,
    type AssistantFileAccess
} from '../../../xpert/assistant-files/commands/index'
import { ProjectProvisioningRuntimeService } from '../../../xpert-project/services/project-provisioning-runtime.service'
import { AgentMiddlewareModelRuntimeService } from './model-runtime.service'
import { AgentMiddlewareRuntimeService } from './middleware-runtime.service'

jest.mock('../../../xpert-agent-execution/observability/observation.service', () => ({
    ExecutionObservationService: class {}
}))

jest.mock('../../../xpert-project/services/conversation-project.service', () => ({
    ConversationProjectService: class {}
}))

jest.mock('../../../xpert/published-access/published-xpert-access.service', () => ({
    PublishedXpertAccessService: class {}
}))

jest.mock('../../../copilot-model/utils/context-size', () => ({
    ensureCopilotModelContextSize: jest.fn()
}))

jest.mock('@langchain/core/callbacks/dispatch', () => ({
    dispatchCustomEvent: jest.fn().mockResolvedValue(undefined)
}))

jest.mock('../../../metrics', () => ({
    applicationMetrics: {
        recordLlmUsage: jest.fn()
    }
}))

jest.mock('../execution', () => {
    const { XpertAgentExecutionStatusEnum } = require('@xpert-ai/contracts')
    const { XpertAgentExecutionUpsertCommand } = require('../../../xpert-agent-execution/commands/upsert.command')
    const { XpertAgentExecutionOneQuery } = require('../../../xpert-agent-execution/queries/get-one.query')

    return {
        wrapAgentExecution:
            (run: (execution: Record<string, unknown>) => Promise<{ output?: unknown; state: unknown }>, params: any) =>
            async () => {
                const { commandBus, queryBus, execution, subscriber, catchError } = params
                execution.status = XpertAgentExecutionStatusEnum.RUNNING

                let subexecution = await commandBus.execute(
                    new XpertAgentExecutionUpsertCommand({
                        ...execution
                    })
                )
                execution.id = subexecution.id
                subscriber?.next({ data: { event: 'start', data: subexecution } })

                let status = XpertAgentExecutionStatusEnum.SUCCESS
                let error = null
                let output = null

                try {
                    const results = await run(execution)
                    output = results?.output ?? null
                    return results?.state
                } catch (caught) {
                    status = XpertAgentExecutionStatusEnum.ERROR
                    error = caught instanceof Error ? caught.message : String(caught)
                    catchError?.(caught).catch(() => undefined)
                    throw caught
                } finally {
                    subexecution = await commandBus.execute(
                        new XpertAgentExecutionUpsertCommand({
                            ...subexecution,
                            ...execution,
                            status,
                            error,
                            outputs: {
                                output
                            }
                        })
                    )
                    await queryBus.execute(new XpertAgentExecutionOneQuery(subexecution.id))
                    subscriber?.next({ data: { event: 'end', data: subexecution } })
                }
            }
    }
})

export function useMiddlewareRuntimeFixture() {
    beforeAll(async () => {
        await i18next.init({ lng: 'en', resources: {} })
    })

    let commandBus: { execute: jest.Mock }

    let queryBus: { execute: jest.Mock }

    let volumeClient: { resolve: jest.Mock }

    let volumeRoot: string

    let workspaceFiles: WorkspaceFilesRuntimeCapabilityService

    let connectors: {
        createScopedApi: jest.Mock
        resolveSelectedRuntimeBindings: jest.Mock
    }

    let artifacts: { createScopedApi: jest.Mock }

    let collaboration: CollaborationService

    let copilotService: CopilotService

    let findAllEnabledCopilotsWithoutMembership: jest.Mock

    let copilotUsage: { recordModelUsage: jest.Mock }

    let actorTokenProvider: { mint: jest.Mock }

    let visualAssetsRuntime: { createScopedApi: jest.Mock }

    let platformCapabilities: DefaultRuntimeCapabilityRegistry

    let assistantTaskRuntime: AssistantTaskRuntimeService

    let service: AgentMiddlewareRuntimeService

    beforeEach(() => {
        ;(applicationMetrics.recordLlmUsage as jest.Mock).mockClear()
        volumeRoot = mkdtempSync(join(tmpdir(), 'xpert-workspace-files-'))
        commandBus = {
            execute: jest.fn(async (command: unknown) =>
                command instanceof ResolveAssistantFileAccessCommand
                    ? resolveTestAssistantFileAccess(command)
                    : undefined
            )
        }
        queryBus = {
            execute: jest.fn(async (query: unknown) =>
                query instanceof FindXpertQuery || query instanceof GetAccessiblePublishedXpertQuery
                    ? {
                          id: query instanceof FindXpertQuery ? query.conditions.id : query.xpertId,
                          organizationId: 'org-1',
                          workspaceId: 'workspace-1',
                          publishAt: new Date('2026-01-01'),
                          agent: { key: 'agent-main' },
                          graph: { nodes: [], connections: [] }
                      }
                    : undefined
            )
        }
        volumeClient = {
            resolve: jest.fn((scope) => createTestVolumeHandle(scope, volumeRoot))
        }
        platformCapabilities = new DefaultRuntimeCapabilityRegistry().register(ProjectAccessRuntimeCapability, {
            listReadable: jest
                .fn()
                .mockResolvedValue([{ projectId: 'project-1', role: 'editor', canManage: false, archived: false }]),
            assertAssistant: jest.fn(),
            assertEdit: jest
                .fn()
                .mockResolvedValue({ projectId: 'project-1', role: 'editor', canManage: false, archived: false }),
            assertManage: jest
                .fn()
                .mockResolvedValue({ projectId: 'project-1', role: 'manager', canManage: true, archived: false })
        })
        workspaceFiles = new WorkspaceFilesRuntimeCapabilityService(
            commandBus,
            volumeClient,
            platformCapabilities.get(ProjectAccessRuntimeCapability)!
        )
        connectors = {
            createScopedApi: jest.fn(() => ({
                getConnector: jest.fn().mockResolvedValue(undefined),
                getConnectorCredential: jest.fn().mockResolvedValue(undefined)
            })),
            resolveSelectedRuntimeBindings: jest.fn().mockResolvedValue([])
        }
        artifacts = {
            createScopedApi: jest.fn((defaults) => ({
                createArtifact: jest.fn(),
                findArtifactBySource: jest.fn(),
                createArtifactVersion: jest.fn(),
                listArtifactVersions: jest.fn(),
                ensureArtifactVersion: jest.fn(),
                createArtifactLink: jest
                    .fn()
                    .mockResolvedValue({ id: 'link-1', publicUrl: 'https://share.test/artifacts/share/one' }),
                createSignedPreviewLink: jest.fn(),
                getArtifactShare: jest.fn(),
                ensureArtifactShare: jest.fn(),
                revokeArtifactShare: jest.fn(),
                getArtifact: jest.fn(),
                listArtifacts: jest.fn(),
                archiveArtifact: jest.fn(),
                deleteArtifact: jest.fn(),
                updateArtifactLinkAccess: jest.fn(),
                revokeArtifactLink: jest.fn(),
                defaults
            }))
        }
        collaboration = new CollaborationService(null!, null!, null!)
        findAllEnabledCopilotsWithoutMembership = jest.fn().mockResolvedValue([])
        copilotService = Object.create(CopilotService.prototype)
        copilotService.findAllEnabledCopilotsWithoutMembership = findAllEnabledCopilotsWithoutMembership
        copilotUsage = {
            recordModelUsage: jest.fn().mockResolvedValue({ requestId: 'request-1', recorded: true, ledgerIds: [] })
        }
        actorTokenProvider = {
            mint: jest.fn((input) => ({
                token: 'actor-token-1',
                expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
                audience: input?.audience ?? 'xpert'
            }))
        }
        visualAssetsRuntime = {
            createScopedApi: jest.fn(() => ({
                issueCandidates: jest.fn().mockResolvedValue({ candidates: [], warnings: [] }),
                prepareImages: jest.fn().mockResolvedValue({ batchRef: 'batch-1', images: [], artifactInputs: [] }),
                consumeImageBatch: jest.fn().mockResolvedValue([]),
                discardImageBatch: jest.fn().mockResolvedValue(undefined)
            }))
        }
        const modelRuntime = new AgentMiddlewareModelRuntimeService(
            commandBus as never,
            queryBus as never,
            {
                t: jest.fn().mockReturnValue('AI model not found')
            } as never,
            copilotService,
            copilotUsage as never
        )
        const fileRuntime = new FileRuntimeService(queryBus as never)
        const invocationRegistry = new AgentRuntimeRegistry({} as DiscoveryService, new Reflector())
        invocationRegistry.register('xpert-task', new AssistantTaskRuntimeStrategy(), {
            kind: 'builtin',
            scopeKey: BUILTIN_GLOBAL_SCOPE
        })
        const invocations = new AgentInvocationRuntime(new MemoryInvocationStore(), invocationRegistry)
        assistantTaskRuntime = new AssistantTaskRuntimeService(
            commandBus as never,
            queryBus as never,
            {
                get: jest.fn((token) =>
                    token === AgentInvocationRuntime
                        ? invocations
                        : token === PublishedXpertAccessService
                          ? {
                                getAccessiblePublishedXpert: (id: string) =>
                                    queryBus.execute(new GetAccessiblePublishedXpertQuery(id, ['agent']))
                            }
                          : undefined
                )
            } as never,
            { execution: jest.fn().mockResolvedValue(null) } as never,
            { read: jest.fn(async (id: string) => unknownExecutionControl({ kind: 'execution', id })) } as never
        )
        const knowledgebaseCatalog: jest.Mocked<Pick<KnowledgebaseCatalogService, 'query' | 'get' | 'getAccess'>> = {
            query: jest.fn(),
            get: jest.fn(),
            getAccess: jest.fn()
        }
        platformCapabilities
            .register(
                KnowledgebaseRuntimeCapability,
                new KnowledgebaseRuntimeService(commandBus as never, queryBus as never, knowledgebaseCatalog as never)
            )
            .register(
                KnowledgebaseDocumentsRuntimeCapability,
                new KnowledgebaseDocumentsRuntimeService(commandBus as never, {
                    create: jest.fn(),
                    status: jest.fn(),
                    append: jest.fn(),
                    complete: jest.fn(),
                    read: jest.fn(),
                    remove: jest.fn()
                })
            )
            .register(
                KnowledgebaseProvisioningRuntimeCapability,
                new KnowledgebaseProvisioningRuntimeService(commandBus as never)
            )
            .register(AssistantTaskRuntimeCapability, assistantTaskRuntime)
            .register(
                ProjectProvisioningRuntimeCapability,
                new ProjectProvisioningRuntimeService(
                    commandBus as never,
                    { purge: jest.fn() } as never,
                    { confirm: jest.fn() } as never
                )
            )
        platformCapabilities
            .register(ConnectorRuntimeFactoryCapability, connectors as never)
            .register(ActorTokenRuntimeFactoryCapability, new ActorTokenRuntimeService(actorTokenProvider as never))
            .register(KnowledgeDocumentVisualAssetsRuntimeFactoryCapability, visualAssetsRuntime)
        service = new AgentMiddlewareRuntimeService(
            modelRuntime,
            fileRuntime,
            workspaceFiles,
            artifacts as never,
            collaboration,
            platformCapabilities,
            {
                createScopedApi: () => ({
                    workspaces: jest.fn(),
                    conversations: jest.fn(),
                    query: jest.fn(),
                    overview: jest.fn(),
                    summary: jest.fn(),
                    get: jest.fn(),
                    compare: jest.fn(),
                    findAnomalies: jest.fn()
                })
            },
            { forView: jest.fn() },
            { forTurn: jest.fn() },
            Object.assign(Object.create(CommandBus.prototype) as CommandBus, { execute: jest.fn() }),
            { createScopedApi: jest.fn() }
        )

        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
    })

    afterEach(() => {
        rmSync(volumeRoot, { recursive: true, force: true })
        jest.restoreAllMocks()
    })

    function mockCreateModelClientDependencies(options?: {
        tokenRecordError?: Error
        parameterRules?: ParameterRule[]
    }) {
        // Model fixtures retain the callback contract used by native execution admission.
        const modelInstance = new FakeStreamingChatModel({ sleep: 0 })
        const getModelInstance = jest.fn().mockReturnValue(modelInstance)

        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof CopilotGetOneQuery) {
                return {
                    id: 'copilot-1',
                    modelProvider: {
                        id: 'provider-1',
                        providerName: 'openai'
                    }
                }
            }

            if (query instanceof GetCopilotProviderModelQuery) {
                return [
                    {
                        modelProperties: {
                            reasoningEffort: 'medium'
                        }
                    }
                ]
            }

            if (query instanceof AIModelGetProviderQuery) {
                return {
                    getModelInstance,
                    getModelManager: () => ({ getParameterRules: () => options?.parameterRules ?? [] })
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof CopilotCheckLimitCommand) {
                return undefined
            }

            if (command instanceof CopilotTokenRecordCommand) {
                if (options?.tokenRecordError) {
                    throw options.tokenRecordError
                }
                return undefined
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        return {
            getModelInstance,
            modelInstance
        }
    }

    return () => ({
        commandBus,
        queryBus,
        volumeClient,
        volumeRoot,
        workspaceFiles,
        connectors,
        artifacts,
        collaboration,
        copilotService,
        findAllEnabledCopilotsWithoutMembership,
        copilotUsage,
        actorTokenProvider,
        visualAssetsRuntime,
        platformCapabilities,
        assistantTaskRuntime,
        service,
        mockCreateModelClientDependencies
    })
}

export function resolveTestAssistantFileAccess(command: ResolveAssistantFileAccessCommand): AssistantFileAccess {
    return {
        scope: {
            tenantId: 'tenant-1',
            userId: 'user-1',
            catalog: 'xperts',
            xpertId: command.assistantId,
            isolateByUser: false
        },
        capabilities: { canList: true, canRead: true, canWrite: true, canDelete: true }
    }
}

function createTestVolumeHandle(scope: VolumeScope, root: string) {
    return new VolumeHandle(scope, root, root, 'https://files.example')
}
