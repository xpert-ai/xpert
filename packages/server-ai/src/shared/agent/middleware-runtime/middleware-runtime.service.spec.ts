import { CommandBus } from '@nestjs/cqrs'
import { unknownExecutionControl } from '@xpert-ai/contracts'
jest.mock('../../../xpert-agent-execution/observability/observation.service', () => ({
    ExecutionObservationService: class {}
}))
jest.mock('../../../xpert-project/services/conversation-project.service', () => ({
    ConversationProjectService: class {}
}))
jest.mock('../../../xpert/published-access/published-xpert-access.service', () => ({
    PublishedXpertAccessService: class {}
}))
import { PublishedXpertAccessService } from '../../../xpert/published-access/index'
import { GetAccessiblePublishedXpertQuery } from '../../../xpert/published-agent/get-accessible-published-xpert.query'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { AgentRuntimeRegistry, BUILTIN_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
import { AgentInvocationRuntime } from '../../../agent-invocation/invocation-runtime'
import { MemoryInvocationStore } from '../../../agent-invocation/invocation-test-store'
import { AssistantTaskRuntimeStrategy } from '../../../agent-invocation/assistant-task-adapter'
jest.mock('../../../copilot-model/utils/context-size', () => ({
    ensureCopilotModelContextSize: jest.fn()
}))

jest.mock('@langchain/core/callbacks/dispatch', () => ({
    dispatchCustomEvent: jest.fn().mockResolvedValue(undefined)
}))

jest.mock('../../../metrics/index', () => ({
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

import {
    AiModelTypeEnum,
    AiProviderRole,
    ChatMessageEventTypeEnum,
    ICopilotModel,
    IModelAccessResolution,
    ModelAccessChannelEnum,
    ModelAccessOwnershipScopeEnum,
    ModelAccessSourceEnum,
    ParameterRule,
    ParameterType,
    XpertAgentExecutionStatusEnum
} from '@xpert-ai/contracts'
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import { FakeStreamingChatModel } from '@langchain/core/utils/testing'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
    ActorTokenRuntimeCapability,
    ActorTokenRuntimeFactoryCapability,
    ConnectorRuntimeFactoryCapability,
    KnowledgeDocumentVisualAssetsRuntimeFactoryCapability,
    AssistantTaskRuntimeCapability,
    CancelConversationCommand,
    createRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    FileRuntimeCapability,
    KnowledgebaseDocumentsRuntimeCapability,
    KnowledgeDocumentVisualAssetsRuntimeCapability,
    KnowledgebaseProvisioningRuntimeCapability,
    ProjectAccessRuntimeCapability,
    ProjectProvisioningRuntimeCapability,
    KnowledgebaseRuntimeCapability,
    RequestContext,
    ArtifactsRuntimeCapability,
    WorkspaceFilesRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import { ConnectorRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { UploadFileCommand } from '@xpert-ai/server-core'
import { of } from 'rxjs'
import i18next from 'i18next'
import { AIModelGetProviderQuery } from '../../../ai-model/queries/get-provider.query'
import { GetCopilotProviderModelQuery } from '../../../copilot-provider/queries/get-model.query'
import { CopilotCheckLimitCommand } from '../../../copilot-user/commands/check-limit.command'
import { CopilotTokenRecordCommand } from '../../../copilot-user/commands/token-record.command'
import { ExceedingLimitException } from '../../../core/errors'
import { CopilotGetOneQuery } from '../../../copilot/queries/get-one.query'
import { GetChatConversationQuery } from '../../../chat-conversation/queries/conversation-get.query'
import { ChatConversationUpsertCommand } from '../../../chat-conversation/commands/upsert.command'
import { CreateWorkspaceFileAssetCommand } from '../../../file-understanding/commands/create-workspace-file-asset.command'
import { GetOwnedStorageFileQuery } from '../../../file-understanding/queries/get-owned-storage-file.query'
import { ResolveAuthorizedFileAssetQuery } from '../../../file-understanding/queries/resolve-authorized-file-asset.query'
import {
    CreateKnowledgebaseFolderCommand,
    CreateKnowledgebaseDocumentsCommand,
    DeleteAgentKnowledgeChunksCommand,
    DeleteKnowledgebaseDocumentsCommand,
    ImportKnowledgebaseArchiveCommand,
    ListKnowledgebaseDocumentsCommand,
    MoveKnowledgebaseDocumentCommand,
    ReprocessKnowledgebaseDocumentsCommand,
    EnsureKnowledgebasesCommand,
    UploadKnowledgebaseDocumentFileCommand,
    WriteAgentKnowledgeChunkCommand
} from '../../../knowledgebase/commands'
import { ConnectAgentKnowledgebasesCommand } from '../../../xpert-agent/commands'
import { KnowledgeSearchQuery, ListWorkspaceKnowledgebasesQuery } from '../../../knowledgebase/queries'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands/upsert.command'
import { XpertAgentExecutionOneQuery } from '../../../xpert-agent-execution/queries/get-one.query'
import { FindAgentExecutionsQuery } from '../../../xpert-agent-execution/queries/find.query'
import { XpertChatCommand } from '../../../xpert/commands/chat.command'
import { FindXpertQuery } from '../../../xpert/queries/get-one.query'
import { EnsureXpertProjectCommand } from '../../../xpert-project/commands'
import { CollaborationService } from '../../../collaboration/collaboration.service'
import { CopilotService } from '../../../copilot/copilot.service'
import { applicationMetrics } from '../../../metrics'
import { WorkspaceFilesRuntimeCapabilityService } from '../../runtime/workspace-files-runtime-capability.service'
import { ActorTokenRuntimeService } from '../../../actor-token/actor-token-runtime.service'
import { ResolveRuntimeSkillPackagesQuery } from '../../../skill-package/queries/resolve-runtime-skill-packages.query'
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

function resolveTestAssistantFileAccess(command: ResolveAssistantFileAccessCommand): AssistantFileAccess {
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

describe('AgentMiddlewareRuntimeService', () => {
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
            commandBus as any,
            queryBus as any,
            {
                t: jest.fn().mockReturnValue('AI model not found')
            } as any,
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
                                    queryBus.execute(new FindXpertQuery({ id }, { relations: ['agent'] }))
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
            artifacts as any,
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
            Object.assign(Object.create(CommandBus.prototype) as CommandBus, { execute: jest.fn() })
        )

        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
    })

    afterEach(() => {
        rmSync(volumeRoot, { recursive: true, force: true })
        jest.restoreAllMocks()
    })

    it('inherits platform capabilities in every scoped runtime', () => {
        const capability = createRuntimeCapability<{ source: string }>('test.platform-capability')
        const implementation = { source: 'platform' }
        platformCapabilities.register(capability, implementation)

        expect(service.api.capabilities?.require(capability)).toBe(implementation)
        expect(service.createScopedApi({ tenantId: 'tenant-1' }).capabilities?.require(capability)).toBe(implementation)
    })

    it('shares the platform domain providers across distinct Agent executions', () => {
        const first = service.createScopedApi({ xpertId: 'assistant-1', projectId: 'project-1' })
        const second = service.createScopedApi({ xpertId: 'assistant-2', projectId: 'project-2' })
        for (const key of [
            KnowledgebaseRuntimeCapability,
            KnowledgebaseDocumentsRuntimeCapability,
            KnowledgebaseProvisioningRuntimeCapability,
            AssistantTaskRuntimeCapability,
            ProjectProvisioningRuntimeCapability
        ]) {
            expect(first.capabilities?.get(key.id)).toBe(platformCapabilities.get(key.id))
            expect(second.capabilities?.get(key.id)).toBe(platformCapabilities.get(key.id))
        }
        expect(first.capabilities?.require(WorkspaceFilesRuntimeCapability)).not.toBe(
            second.capabilities?.require(WorkspaceFilesRuntimeCapability)
        )
    })

    it('emits middleware events as chat events without agent identity', async () => {
        await service.api.emitMiddlewareEvent({
            middlewareName: 'ModelRetryMiddleware',
            middlewareKey: 'model-retry-node',
            title: 'Model retry',
            message: 'Retrying model call, attempt 2/3',
            status: 'running',
            phase: 'retry_started',
            executionId: 'exec-1',
            threadId: 'thread-1',
            agentKey: 'should-not-leak'
        } as any)

        expect(dispatchCustomEvent).toHaveBeenCalledWith(
            ChatMessageEventTypeEnum.ON_CHAT_EVENT,
            expect.objectContaining({
                type: 'middleware_event',
                middlewareName: 'ModelRetryMiddleware',
                middlewareKey: 'model-retry-node',
                title: 'Model retry',
                message: 'Retrying model call, attempt 2/3',
                status: 'running',
                phase: 'retry_started',
                executionId: 'exec-1',
                threadId: 'thread-1',
                created_date: expect.any(String)
            })
        )
        expect((dispatchCustomEvent as jest.Mock).mock.calls[0][1]).not.toHaveProperty('agentKey')
    })

    it('passes host-validated portable skill selections into Assistant Task chat runs', async () => {
        const commands: unknown[] = []
        const selectedSkillRefs = [
            {
                pluginName: '@acme/plugin-example-app',
                componentKey: 'outline-planning'
            }
        ]
        jest.spyOn(assistantTaskRuntime as any, 'resolveAssistantTaskSkillSelection').mockResolvedValue({
            workspaceId: 'workspace-1',
            skillIds: ['skill-outline-1']
        })
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)
            if (command instanceof ChatConversationUpsertCommand) {
                return { id: command.entity.id, threadId: 'thread-1' }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return { ...command.execution, id: command.execution.id, threadId: 'thread-1' }
            }
            if (command instanceof XpertChatCommand) {
                return of()
            }
            return null
        })

        await service.api.capabilities?.require(AssistantTaskRuntimeCapability).startTask({
            xpertId: 'xpert-1',
            agentKey: 'Agent_Outline',
            taskId: 'task-1',
            prompt: 'Plan this outline.',
            selectedSkillRefs
        })

        expect((assistantTaskRuntime as any).resolveAssistantTaskSkillSelection).toHaveBeenCalledWith(
            'xpert-1',
            'Agent_Outline',
            selectedSkillRefs
        )
        const chatCommand = commands.find((command) => command instanceof XpertChatCommand) as XpertChatCommand
        expect(chatCommand.options.assistantTaskSkillSelection).toEqual({
            workspaceId: 'workspace-1',
            skillIds: ['skill-outline-1']
        })
    })

    it('namespaces Assistant-owned skills for project-bound Assistant Task runs', async () => {
        const commands: unknown[] = []
        const selectedSkillRefs = [
            {
                pluginName: '@acme/plugin-example-app',
                componentKey: 'chapter-authoring'
            }
        ]
        jest.spyOn(assistantTaskRuntime as any, 'resolveAssistantTaskSkillSelection').mockResolvedValue({
            workspaceId: 'workspace-1',
            skillIds: ['skill-authoring-1']
        })
        commandBus.execute.mockImplementation(async (command) => {
            commands.push(command)
            if (command instanceof ChatConversationUpsertCommand) {
                return { id: command.entity.id, threadId: 'thread-1' }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return { ...command.execution, id: command.execution.id, threadId: 'thread-1' }
            }
            if (command instanceof XpertChatCommand) {
                return of()
            }
            return null
        })

        await service.api.capabilities?.require(AssistantTaskRuntimeCapability).startTask({
            xpertId: 'xpert-1',
            agentKey: 'Agent_Authoring',
            projectId: 'project-1',
            prompt: 'Write this chapter.',
            selectedSkillRefs
        })

        const chatCommand = commands.find((command) => command instanceof XpertChatCommand) as XpertChatCommand
        expect(chatCommand.options.assistantTaskSkillSelection).toEqual({
            workspaceId: 'workspace-1',
            skillIds: ['runtime-skill/v1/xpert/xpert-1/skill-authoring-1']
        })
    })

    it('resolves portable plugin skills only through the target Agent direct Skills Middleware', async () => {
        const xpert = {
            id: 'xpert-1',
            workspaceId: 'workspace-1',
            agent: { key: 'Agent_Outline' },
            agents: [],
            graph: {
                nodes: [
                    {
                        key: 'Middleware_Skills',
                        type: 'workflow',
                        entity: {
                            type: 'middleware',
                            provider: 'skillsMiddleware',
                            options: { skills: ['skill-outline-1'] }
                        }
                    }
                ],
                connections: [
                    {
                        type: 'workflow',
                        from: 'Agent_Outline',
                        to: 'Middleware_Skills'
                    }
                ]
            }
        }
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof ResolveRuntimeSkillPackagesQuery) {
                return [
                    {
                        id: 'skill-outline-1',
                        sharedSkillId: 'plugin:@acme/plugin-example-app:skill:outline-planning'
                    }
                ]
            }
            return xpert
        })

        await expect(
            (assistantTaskRuntime as any).resolveAssistantTaskSkillSelection('xpert-1', 'Agent_Outline', [
                { pluginName: '@acme/plugin-example-app', componentKey: 'outline-planning' }
            ])
        ).resolves.toEqual({ workspaceId: 'workspace-1', skillIds: ['skill-outline-1'] })
        await expect(
            (assistantTaskRuntime as any).resolveAssistantTaskSkillSelection('xpert-1', 'Agent_Outline', [
                { pluginName: '@acme/plugin-example-app', componentKey: 'service' }
            ])
        ).rejects.toThrow(/not directly connected/)
    })

    it('registers the connector runtime capability', async () => {
        const connectorApi = service.api.capabilities?.require(ConnectorRuntimeCapability)

        await expect(
            connectorApi?.getConnector({
                workspaceId: 'workspace-1',
                provider: 'lark',
                connectorId: 'connector-1'
            })
        ).resolves.toBeUndefined()
        await expect(
            connectorApi?.getConnectorCredential?.({
                workspaceId: 'workspace-1',
                provider: 'lark',
                connectorId: 'connector-1'
            })
        ).resolves.toBeUndefined()
    })

    it('uses the exact invocation scope for Connector preflight and runtime credentials', async () => {
        const scope = {
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1',
            projectId: 'project-1',
            xpertId: 'xpert-1',
            connectorBindingIds: ['binding-1']
        }
        const scopedConnectorApi = {
            getConnector: jest.fn().mockResolvedValue({ id: 'binding-1' }),
            getConnectorCredential: jest.fn().mockResolvedValue({ token: 'scoped-token' })
        }
        connectors.createScopedApi.mockReturnValueOnce(scopedConnectorApi)

        await service.resolveSelectedConnectorRuntimeBindings(scope)
        const runtime = service.createScopedApi(scope)

        expect(connectors.resolveSelectedRuntimeBindings).toHaveBeenCalledWith(['binding-1'], scope)
        expect(connectors.createScopedApi).toHaveBeenCalledWith(expect.objectContaining(scope))
        expect(runtime.capabilities?.require(ConnectorRuntimeCapability)).toBe(scopedConnectorApi)
    })

    it('registers the execution-scoped KnowledgeDocument visual assets capability', async () => {
        const scope = {
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            conversationId: 'conversation-1',
            agentKey: 'Agent_VisualReviewer',
            executionId: 'execution-1'
        }
        const runtime = service.createScopedApi(scope)
        const visualAssets = runtime.capabilities?.require(KnowledgeDocumentVisualAssetsRuntimeCapability)

        await expect(
            visualAssets?.issueCandidates({
                knowledgebaseId: 'kb-1',
                knowledgeDocumentId: 'doc-1',
                query: 'motor nameplate',
                textAnchors: [],
                maxAssets: 3,
                businessScope: {
                    namespace: 'bom.requirement-evidence',
                    attributes: { caseId: 'case-1', baselineId: 'baseline-1', runId: 'run-1' },
                    sourceDocumentId: 'source-1'
                }
            })
        ).resolves.toEqual({ candidates: [], warnings: [] })
        expect(visualAssetsRuntime.createScopedApi).toHaveBeenCalledWith(expect.objectContaining(scope), {
            resolveExecutionScope: expect.any(Function),
            workspaceFiles: expect.objectContaining({
                writeRuntimeBuffer: expect.any(Function)
            })
        })
    })

    it('does not expose workspace or visual-asset capabilities from the unbound global runtime', () => {
        expect(service.api.capabilities?.has(WorkspaceFilesRuntimeCapability)).toBe(false)
        expect(service.api.capabilities?.has(KnowledgeDocumentVisualAssetsRuntimeCapability)).toBe(false)
        expect(visualAssetsRuntime.createScopedApi).not.toHaveBeenCalled()
    })

    it('resolves the organization model provider connection before the tenant provider', async () => {
        findAllEnabledCopilotsWithoutMembership.mockResolvedValue([
            {
                id: 'tenant-copilot',
                role: AiProviderRole.Primary,
                organizationId: null,
                modelProvider: {
                    id: 'tenant-provider',
                    organizationId: null,
                    providerName: 'zhipuai',
                    credentials: { api_key: 'tenant-key' },
                    isValid: true
                }
            },
            {
                id: 'organization-copilot',
                role: AiProviderRole.Secondary,
                organizationId: 'org-1',
                modelProvider: {
                    id: 'organization-provider',
                    organizationId: 'org-1',
                    providerName: 'zhipuai',
                    credentials: { api_key: 'organization-key' },
                    isValid: true
                }
            }
        ])
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof AIModelGetProviderQuery) {
                return {
                    getBaseUrl: (credentials: { api_key: string }) =>
                        `https://${credentials.api_key}.example/api/paas/v4`,
                    getAuthorization: (credentials: { api_key: string }) => `Bearer ${credentials.api_key}`
                }
            }
            return undefined
        })

        const runtime = service.createScopedApi({ tenantId: 'tenant-1', organizationId: 'org-1' })
        expect(runtime.getModelProvider).toBeDefined()
        const connection = await runtime.getModelProvider?.('zhipuai')

        expect(findAllEnabledCopilotsWithoutMembership).toHaveBeenCalledWith('tenant-1', 'org-1')
        expect(connection).toEqual({
            providerScopeId: 'organization-provider',
            copilotId: 'organization-copilot',
            organizationId: 'org-1',
            provider: 'zhipuai',
            baseURL: 'https://organization-key.example/api/paas/v4',
            authorization: 'Bearer organization-key',
            resolveModelAccess: expect.any(Function),
            resolvePricingSnapshot: expect.any(Function),
            reportUsage: expect.any(Function)
        })
    })

    it('resolves provider-backed AIGC access before invocation and preserves it for usage recording', async () => {
        const modelAccess = {
            allowed: true,
            channel: ModelAccessChannelEnum.Xpert,
            billableUserId: 'billing-user-1',
            copilotId: 'organization-copilot',
            copilotModelId: 'video-model',
            provider: 'zhipuai',
            modelType: AiModelTypeEnum.VIDEO,
            model: 'video-model',
            accessSource: ModelAccessSourceEnum.Grant,
            grantId: 'grant-1',
            multiplier: 1.5,
            scope: ModelAccessOwnershipScopeEnum.Organization,
            organizationId: 'org-1'
        } satisfies IModelAccessResolution
        findAllEnabledCopilotsWithoutMembership.mockResolvedValue([
            {
                id: 'organization-copilot',
                role: AiProviderRole.Primary,
                organizationId: 'org-1',
                modelProvider: {
                    id: 'organization-provider',
                    organizationId: 'org-1',
                    providerName: 'zhipuai',
                    credentials: { api_key: 'organization-key' },
                    isValid: true
                }
            }
        ])
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof AIModelGetProviderQuery) {
                return {
                    getBaseUrl: () => 'https://api.example',
                    getAuthorization: () => 'Bearer organization-key',
                    getModelManager: () => ({
                        getUsagePricingSnapshot: jest.fn().mockReturnValue({
                            capturedAt: '2026-08-17T00:00:00.000Z',
                            rules: []
                        })
                    })
                }
            }
            return undefined
        })
        commandBus.execute.mockImplementation(async (command) => {
            if (command instanceof CopilotCheckLimitCommand) return modelAccess
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const connection = await service.getModelProvider('zhipuai', {
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'runtime-user-1',
            xpertId: 'xpert-1',
            executionId: 'execution-1'
        })
        const access = await connection.resolveModelAccess?.({
            requestId: 'request-1',
            model: 'video-model',
            operation: 'text_to_video',
            modality: 'video',
            startedAt: '2026-08-17T00:00:00.000Z'
        })
        await connection.reportUsage(
            {
                requestId: 'request-1',
                model: 'video-model',
                modelType: AiModelTypeEnum.VIDEO,
                operation: 'text_to_video',
                modality: 'video',
                metrics: [{ unit: 'generation', quantity: 1, authority: 'provider' }]
            },
            access
        )

        const accessCommand = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof CopilotCheckLimitCommand
        )?.[0] as CopilotCheckLimitCommand
        expect(accessCommand.input).toEqual(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                userId: 'runtime-user-1',
                xpertId: 'xpert-1',
                model: 'video-model',
                modelType: AiModelTypeEnum.VIDEO
            })
        )
        expect(copilotUsage.recordModelUsage).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'billing-user-1',
                modelAccess,
                originExecutionId: 'execution-1'
            }),
            expect.objectContaining({ requestId: 'request-1' }),
            expect.any(Object)
        )
    })

    it('resolves the exact model provider connection captured by the runtime scope', async () => {
        findAllEnabledCopilotsWithoutMembership.mockResolvedValue([
            {
                id: 'organization-copilot',
                role: AiProviderRole.Primary,
                organizationId: 'org-1',
                modelProvider: {
                    id: 'organization-provider',
                    organizationId: 'org-1',
                    providerName: 'zhipuai',
                    credentials: { api_key: 'organization-key' },
                    isValid: true
                }
            },
            {
                id: 'tenant-copilot',
                role: AiProviderRole.Secondary,
                organizationId: null,
                modelProvider: {
                    id: 'captured-provider',
                    organizationId: null,
                    providerName: 'zhipuai',
                    credentials: { api_key: 'captured-key' },
                    isValid: true
                }
            }
        ])
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof AIModelGetProviderQuery) {
                return {
                    getBaseUrl: (credentials: { api_key: string }) => `https://${credentials.api_key}.example`,
                    getAuthorization: (credentials: { api_key: string }) => `Bearer ${credentials.api_key}`
                }
            }
            return undefined
        })

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            providerScopeId: 'captured-provider'
        })
        const connection = await runtime.getModelProvider?.('zhipuai')

        expect(connection).toEqual(
            expect.objectContaining({
                providerScopeId: 'captured-provider',
                authorization: 'Bearer captured-key'
            })
        )
    })

    it('requires a configured model provider for provider-backed tools', async () => {
        const runtime = service.createScopedApi({ tenantId: 'tenant-1', organizationId: 'org-1' })
        if (!runtime.getModelProvider) {
            throw new Error('Expected the host runtime to expose model provider resolution.')
        }
        await expect(runtime.getModelProvider('zhipuai')).rejects.toThrow(/zhipuai/)
    })

    it('registers the actor token runtime capability with scoped act context', async () => {
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1'
        } as any)
        const runtime = service.createScopedApi({
            xpertId: 'xpert-1',
            conversationId: 'conversation-1',
            executionId: 'execution-1'
        })

        const actorTokenApi = runtime.capabilities?.require(ActorTokenRuntimeCapability)
        const first = await actorTokenApi?.getToken({
            audience: 'plugins',
            ttlSeconds: 60,
            act: {
                middleware_name: 'data-xpert-ai-tools'
            }
        })
        const second = await actorTokenApi?.getToken({
            audience: 'plugins',
            ttlSeconds: 60,
            act: {
                middleware_name: 'data-xpert-ai-tools'
            }
        })

        expect(first).toEqual(
            expect.objectContaining({
                token: 'actor-token-1',
                audience: 'plugins'
            })
        )
        expect(second).toBe(first)
        expect(actorTokenProvider.mint).toHaveBeenCalledTimes(1)
        expect(actorTokenProvider.mint).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                audience: 'plugins',
                ttlSeconds: 60,
                act: expect.objectContaining({
                    sub: 'xpert_agent',
                    xpert_id: 'xpert-1',
                    conversation_id: 'conversation-1',
                    execution_id: 'execution-1',
                    middleware_name: 'data-xpert-ai-tools'
                })
            })
        )
    })

    it('registers the artifacts runtime capability with the middleware scope', async () => {
        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1',
            workspaceId: 'workspace-1',
            xpertId: 'xpert-1'
        })
        const artifactsApi = runtime.capabilities?.require(ArtifactsRuntimeCapability) as {
            defaults?: Record<string, unknown>
        }

        expect(artifacts.createScopedApi).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                userId: 'user-1',
                workspaceId: 'workspace-1',
                xpertId: 'xpert-1'
            })
        )
        expect(artifactsApi.defaults).toMatchObject({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1',
            workspaceId: 'workspace-1',
            xpertId: 'xpert-1'
        })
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

    it('creates a model client and records token usage through the runtime facade', async () => {
        const { getModelInstance, modelInstance } = mockCreateModelClientDependencies({
            parameterRules: [
                { name: 'max_tokens', label: { en_US: 'Maximum tokens' }, type: ParameterType.INT, default: 4096 },
                { name: 'temperature', label: { en_US: 'Temperature' }, type: ParameterType.FLOAT, default: 0.7 }
            ]
        })
        const usageCallback = jest.fn()
        const executionUsageCallback = jest.fn()
        const runtime = service.createScopedApi({ usageCallback: executionUsageCallback })

        const client = await runtime.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'gpt-4o-mini',
                modelType: AiModelTypeEnum.LLM,
                options: { temperature: 0.3 }
            } as ICopilotModel,
            {
                usageCallback
            }
        )

        expect(client).toBe(modelInstance)
        expect(commandBus.execute).toHaveBeenCalledWith(expect.any(CopilotCheckLimitCommand))
        expect(getModelInstance).toHaveBeenCalledWith(
            AiModelTypeEnum.LLM,
            expect.objectContaining({
                model: 'gpt-4o-mini',
                options: { temperature: 0.3, max_tokens: 4096 },
                copilot: expect.objectContaining({
                    id: 'copilot-1'
                })
            }),
            expect.objectContaining({
                modelProperties: {
                    reasoningEffort: 'medium'
                }
            })
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        const usage = {
            promptTokens: 40,
            completionTokens: 2,
            totalTokens: 42,
            totalPrice: 1.25,
            currency: 'USD',
            latency: 1200
        }

        await modelOptions.handleLLMTokens({
            model: 'gpt-4o-mini',
            requestId: 'llm-run-1',
            usage
        })

        expect(usageCallback).toHaveBeenCalledWith(usage)
        expect(executionUsageCallback).toHaveBeenCalledWith(usage)
        expect(applicationMetrics.recordLlmUsage).toHaveBeenCalledWith({
            provider: 'openai',
            model: 'gpt-4o-mini',
            inputTokens: 40,
            outputTokens: 2,
            totalTokens: 42,
            totalPrice: 1.25,
            currency: 'USD',
            responseLatencySeconds: 1.2
        })

        const tokenRecordCommand = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof CopilotTokenRecordCommand
        )?.[0] as CopilotTokenRecordCommand

        expect(tokenRecordCommand.input).toEqual(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                userId: 'user-1',
                requestId: 'llm-run-1',
                model: 'gpt-4o-mini',
                tokenUsed: 42,
                priceUsed: 1.25,
                currency: 'USD'
            })
        )
    })

    it('creates observation clients without checking or recording generation usage', async () => {
        const { getModelInstance } = mockCreateModelClientDependencies()
        const usageCallback = jest.fn()
        const executionUsageCallback = jest.fn()
        const runtime = service.createScopedApi({ usageCallback: executionUsageCallback })

        await runtime.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'video-model',
                modelType: AiModelTypeEnum.VIDEO
            } as ICopilotModel,
            { purpose: 'observe', usageCallback }
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        await modelOptions.handleLLMTokens({
            model: 'video-model',
            usage: { promptTokens: 5, completionTokens: 1, totalTokens: 6 }
        })

        expect(commandBus.execute.mock.calls.some(([command]) => command instanceof CopilotCheckLimitCommand)).toBe(
            false
        )
        expect(commandBus.execute.mock.calls.some(([command]) => command instanceof CopilotTokenRecordCommand)).toBe(
            false
        )
        expect(usageCallback).not.toHaveBeenCalled()
        expect(executionUsageCallback).not.toHaveBeenCalled()
        expect(applicationMetrics.recordLlmUsage).not.toHaveBeenCalled()
    })

    it('forwards estimated usage to execution without recording provider billing', async () => {
        const { getModelInstance } = mockCreateModelClientDependencies()
        const executionUsageCallback = jest.fn()
        const runtime = service.createScopedApi({ usageCallback: executionUsageCallback })

        await runtime.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'gpt-4o-mini',
                modelType: AiModelTypeEnum.LLM
            } as ICopilotModel,
            {}
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        const usage = {
            totalTokens: 42,
            totalPrice: 0,
            currency: 'USD',
            type: 'estimated'
        }
        await modelOptions.handleLLMTokens({ model: 'gpt-4o-mini', usage })

        expect(executionUsageCallback).toHaveBeenCalledWith(usage)
        expect(applicationMetrics.recordLlmUsage).not.toHaveBeenCalled()
        expect(commandBus.execute.mock.calls.some(([command]) => command instanceof CopilotTokenRecordCommand)).toBe(
            false
        )
    })

    it('leaves application metrics to the callback for legacy direct model clients', async () => {
        const { getModelInstance } = mockCreateModelClientDependencies()
        const usageCallback = jest.fn()

        await service.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'gpt-4o-mini',
                modelType: AiModelTypeEnum.LLM
            } as ICopilotModel,
            { usageCallback }
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        const usage = {
            promptTokens: 40,
            completionTokens: 2,
            totalTokens: 42
        }
        await modelOptions.handleLLMTokens({ model: 'gpt-4o-mini', usage })

        expect(usageCallback).toHaveBeenCalledWith(usage)
        expect(applicationMetrics.recordLlmUsage).not.toHaveBeenCalled()
    })

    it('aborts the active model request when token recording hits an exceeding-limit error', async () => {
        const { getModelInstance } = mockCreateModelClientDependencies({
            tokenRecordError: new ExceedingLimitException('quota exceeded')
        })
        const abortController = {
            abort: jest.fn(),
            signal: {
                aborted: false
            }
        } as any

        await service.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'gpt-4o-mini',
                modelType: 'LLM'
            } as any,
            {
                abortController,
                usageCallback: jest.fn()
            }
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        await modelOptions.handleLLMTokens({
            model: 'gpt-4o-mini',
            usage: {
                totalTokens: 99,
                totalPrice: 2,
                currency: 'USD'
            }
        })

        expect(abortController.abort).toHaveBeenCalledWith('quota exceeded')
    })

    it('wraps workflow node execution and preserves start/end lifecycle events', async () => {
        const upsertCommands: XpertAgentExecutionUpsertCommand[] = []
        const subscriber = {
            next: jest.fn()
        }

        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                upsertCommands.push(command)
                return {
                    id: 'subexec-1',
                    ...command.execution
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: query.id,
                    status: XpertAgentExecutionStatusEnum.SUCCESS
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const result = await service.wrapWorkflowNodeExecution(
            async (execution) => {
                expect(execution.id).toBe('subexec-1')
                return {
                    state: 'done',
                    output: 'tracked output'
                }
            },
            {
                execution: {
                    category: 'workflow',
                    type: 'middleware',
                    title: 'Tracked Middleware',
                    threadId: 'thread-1'
                } as any,
                subscriber: subscriber as any
            }
        )

        expect(result).toBe('done')
        expect(upsertCommands).toHaveLength(2)
        expect(upsertCommands[0].execution.status).toBe(XpertAgentExecutionStatusEnum.RUNNING)
        expect(upsertCommands[1].execution.status).toBe(XpertAgentExecutionStatusEnum.SUCCESS)
        expect(upsertCommands[1].execution.outputs).toEqual({
            output: 'tracked output'
        })
        expect(subscriber.next).toHaveBeenCalledTimes(2)
    })

    it('records error state when wrapped workflow execution fails', async () => {
        const upsertCommands: XpertAgentExecutionUpsertCommand[] = []
        const catchError = jest.fn().mockResolvedValue(undefined)
        const subscriber = {
            next: jest.fn()
        }

        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                upsertCommands.push(command)
                return {
                    id: 'subexec-2',
                    ...command.execution
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: query.id,
                    status: XpertAgentExecutionStatusEnum.ERROR
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        await expect(
            service.wrapWorkflowNodeExecution(
                async () => {
                    throw new Error('boom')
                },
                {
                    execution: {
                        category: 'workflow',
                        type: 'middleware',
                        title: 'Failing Middleware'
                    } as any,
                    subscriber: subscriber as any,
                    catchError
                }
            )
        ).rejects.toThrow('boom')

        await Promise.resolve()

        expect(upsertCommands).toHaveLength(2)
        expect(upsertCommands[1].execution.status).toBe(XpertAgentExecutionStatusEnum.ERROR)
        expect(upsertCommands[1].execution.error).toBe('boom')
        expect(catchError).toHaveBeenCalledWith(expect.any(Error))
        expect(subscriber.next).toHaveBeenCalledTimes(2)
    })

    it('exposes knowledgebase search through the runtime facade', async () => {
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof KnowledgeSearchQuery) {
                return {
                    documents: [
                        {
                            pageContent: 'Product profile',
                            metadata: {
                                rootId: 'root-1',
                                score: 0.92
                            }
                        }
                    ],
                    diagnostics: []
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const docs = await service.api.capabilities?.require(KnowledgebaseRuntimeCapability).search({
            knowledgebaseIds: ['kb-1'],
            query: 'YBX4 180M',
            k: 5,
            filter: {
                kind: 'condition',
                field: 'documentType',
                operator: 'eq',
                value: {
                    kind: 'literal',
                    value: 'bom-product-profile'
                }
            },
            retrieval: {
                mode: 'hybrid'
            },
            source: 'test',
            requestId: 'request-1'
        })

        expect(docs?.documents[0].metadata?.['rootId']).toBe('root-1')
        const query = queryBus.execute.mock.calls[0][0] as KnowledgeSearchQuery
        expect(query.input).toEqual(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                knowledgebases: ['kb-1'],
                query: 'YBX4 180M',
                source: 'test',
                id: 'request-1'
            })
        )
    })

    it('lists workspace knowledgebases through the runtime facade', async () => {
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof ListWorkspaceKnowledgebasesQuery) {
                return [
                    {
                        id: 'kb-1',
                        name: '业务知识库',
                        type: 'Standard',
                        status: 'ready',
                        permission: 'Private',
                        workspaceId: 'workspace-1',
                        documentNum: 3,
                        chunkNum: 12
                    }
                ]
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const items = await service.api.capabilities?.require(KnowledgebaseRuntimeCapability).list({
            workspaceId: 'workspace-1',
            limit: 20
        })

        expect(items).toEqual([
            expect.objectContaining({
                id: 'kb-1',
                name: '业务知识库',
                workspaceId: 'workspace-1',
                documentNum: 3,
                chunkNum: 12
            })
        ])
        const query = queryBus.execute.mock.calls[0][0] as ListWorkspaceKnowledgebasesQuery
        expect(query.input).toEqual({
            workspaceId: 'workspace-1',
            published: undefined,
            limit: 20
        })
    })

    it('exposes managed knowledgebase provisioning and Agent binding through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof EnsureKnowledgebasesCommand) {
                return {
                    namespace: command.input.namespace,
                    workspaceId: command.input.workspaceId,
                    knowledgebases: command.input.knowledgebases.map((item, index) => ({
                        id: `kb-${index + 1}`,
                        key: item.key,
                        name: item.name,
                        operation: 'created'
                    }))
                }
            }
            if (command instanceof ConnectAgentKnowledgebasesCommand) {
                return {
                    xpertId: command.input.xpertId,
                    agentKey: command.input.agentKey,
                    knowledgebaseIds: command.input.knowledgebaseIds,
                    addedKnowledgebaseIds: command.input.knowledgebaseIds
                }
            }
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const capability = service.api.capabilities?.require(KnowledgebaseProvisioningRuntimeCapability)
        const ensured = await capability?.ensure({
            workspaceId: 'workspace-1',
            namespace: 'managed_knowledge_four_layer',
            inheritEmbeddingModel: true,
            knowledgebases: [
                {
                    key: 'source',
                    name: 'BOM Source',
                    description: 'Managed source documents',
                    permission: 'private',
                    graphRag: { enabled: true }
                }
            ]
        })
        const connected = await capability?.connectAgent({
            workspaceId: 'workspace-1',
            xpertId: 'xpert-1',
            agentKey: 'Agent_Main',
            knowledgebaseIds: ensured?.knowledgebases.map((item) => item.id) ?? []
        })

        expect(ensured?.knowledgebases).toEqual([
            expect.objectContaining({ id: 'kb-1', key: 'source', operation: 'created' })
        ])
        expect((commandBus.execute.mock.calls[0][0] as EnsureKnowledgebasesCommand).input.inheritEmbeddingModel).toBe(
            true
        )
        expect(
            (commandBus.execute.mock.calls[0][0] as EnsureKnowledgebasesCommand).input.knowledgebases[0].graphRag
        ).toEqual({
            enabled: true
        })
        expect(connected).toEqual(
            expect.objectContaining({
                xpertId: 'xpert-1',
                agentKey: 'Agent_Main',
                knowledgebaseIds: ['kb-1']
            })
        )
        expect(commandBus.execute.mock.calls[0][0]).toBeInstanceOf(EnsureKnowledgebasesCommand)
        expect(commandBus.execute.mock.calls[1][0]).toBeInstanceOf(ConnectAgentKnowledgebasesCommand)
    })

    it('exposes idempotent platform Project provisioning through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof EnsureXpertProjectCommand) {
                return {
                    projectId: command.input.projectId,
                    workspaceId: command.input.workspaceId,
                    xpertIds: [command.input.xpertId],
                    operation: 'created'
                }
            }
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(ProjectProvisioningRuntimeCapability).ensure({
            projectId: 'project-1',
            workspaceId: 'workspace-1',
            xpertId: 'xpert-1',
            name: 'Tender project',
            status: 'active'
        })

        expect(result).toEqual({
            projectId: 'project-1',
            workspaceId: 'workspace-1',
            xpertIds: ['xpert-1'],
            operation: 'created'
        })
        expect(commandBus.execute.mock.calls[0][0]).toBeInstanceOf(EnsureXpertProjectCommand)
    })

    it('exposes knowledgebase chunk write through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof WriteAgentKnowledgeChunkCommand) {
                return {
                    status: 'created',
                    chunkId: 'chunk-1'
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseRuntimeCapability).writeChunk({
            xpertId: 'xpert-1',
            agentKey: 'agent-1',
            knowledgebaseIds: ['kb-1'],
            knowledgebaseId: 'kb-1',
            text: 'BOM profile',
            title: 'BOM root',
            metadata: {
                rootId: 'root-1'
            },
            writeKey: 'bom-root:root-1'
        })

        expect(result?.status).toBe('created')
        const command = commandBus.execute.mock.calls[0][0] as WriteAgentKnowledgeChunkCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                xpertId: 'xpert-1',
                agentKey: 'agent-1',
                knowledgebaseId: 'kb-1',
                writeKey: 'bom-root:root-1'
            })
        )
    })

    it('exposes knowledgebase chunk deletion through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof DeleteAgentKnowledgeChunksCommand) {
                return {
                    deletedCount: 2,
                    knowledgebaseId: 'kb-1'
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseRuntimeCapability).deleteChunks({
            xpertId: 'xpert-1',
            agentKey: 'agent-1',
            knowledgebaseIds: ['kb-1'],
            knowledgebaseId: 'kb-1',
            writeKeyPrefix: 'bom-product-profile:v2:root-1:'
        })

        expect(result?.deletedCount).toBe(2)
        const command = commandBus.execute.mock.calls[0][0] as DeleteAgentKnowledgeChunksCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                xpertId: 'xpert-1',
                agentKey: 'agent-1',
                knowledgebaseId: 'kb-1',
                writeKeyPrefix: 'bom-product-profile:v2:root-1:'
            })
        )
    })

    it('exposes the knowledgebase document catalog through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ListKnowledgebaseDocumentsCommand) {
                return { documents: [{ id: 'doc-1', name: 'agreement.pdf' }], total: 1, page: 1, pageSize: 20 }
            }
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseDocumentsRuntimeCapability).listDocuments({
            knowledgebaseId: 'kb-1',
            page: 1,
            pageSize: 20,
            search: 'agreement'
        })

        expect(result?.documents[0]?.id).toBe('doc-1')
        const command = commandBus.execute.mock.calls[0][0] as ListKnowledgebaseDocumentsCommand
        expect(command.input).toEqual({ knowledgebaseId: 'kb-1', page: 1, pageSize: 20, search: 'agreement' })
    })

    it('exposes idempotent folder creation and governed document moves through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof CreateKnowledgebaseFolderCommand) {
                return { knowledgebaseId: 'kb-1', folder: { id: 'folder-case', name: '26B31301' } }
            }
            if (command instanceof MoveKnowledgebaseDocumentCommand) {
                return {
                    knowledgebaseId: 'kb-1',
                    document: { id: 'doc-1', parentId: 'folder-case' },
                    affectedDocumentIds: ['doc-1']
                }
            }
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const api = service.api.capabilities?.require(KnowledgebaseDocumentsRuntimeCapability)
        const folder = await api?.createFolder({ knowledgebaseId: 'kb-1', parentId: 'folder-cases', name: '26B31301' })
        const moved = await api?.moveDocument({
            knowledgebaseId: 'kb-1',
            documentId: 'doc-1',
            parentId: 'folder-case',
            expectedVersion: 2
        })

        expect(folder?.folder.id).toBe('folder-case')
        expect(moved?.document.parentId).toBe('folder-case')
        expect(
            commandBus.execute.mock.calls.some(([command]) => command instanceof CreateKnowledgebaseFolderCommand)
        ).toBe(true)
        expect(
            commandBus.execute.mock.calls.some(([command]) => command instanceof MoveKnowledgebaseDocumentCommand)
        ).toBe(true)
    })

    it('exposes knowledgebase document upload through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof UploadKnowledgebaseDocumentFileCommand) {
                return {
                    name: 'reference.pdf',
                    filePath: 'files/reference.pdf',
                    fileUrl: 'https://files.example/reference.pdf',
                    sourceHash: 'hash-1'
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseDocumentsRuntimeCapability).uploadFile({
            knowledgebaseId: 'kb-1',
            file: {
                buffer: Buffer.from('pdf'),
                originalname: 'reference.pdf',
                mimetype: 'application/pdf'
            },
            path: 'contract-reference-packages/25C13087'
        })

        expect(result?.sourceHash).toBe('hash-1')
        const command = commandBus.execute.mock.calls[0][0] as UploadKnowledgebaseDocumentFileCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                knowledgebaseId: 'kb-1',
                path: 'contract-reference-packages/25C13087',
                file: expect.objectContaining({
                    originalname: 'reference.pdf'
                })
            })
        )
    })

    it('exposes knowledgebase archive import through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ImportKnowledgebaseArchiveCommand) {
                return {
                    archive: {
                        name: 'reference.zip',
                        filePath: 'files/reference.zip',
                        fileUrl: 'https://files.example/reference.zip'
                    },
                    documents: [{ id: 'doc-1', name: 'spec.pdf', knowledgebaseId: 'kb-1' }],
                    skipped: [],
                    warnings: [],
                    processingStarted: true
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(KnowledgebaseDocumentsRuntimeCapability).importArchive({
            knowledgebaseId: 'kb-1',
            file: {
                buffer: Buffer.from('zip'),
                originalname: 'reference.zip',
                mimetype: 'application/zip'
            },
            packageCode: '25C13087',
            process: true
        })

        expect(result?.documents[0]?.id).toBe('doc-1')
        const command = commandBus.execute.mock.calls[0][0] as ImportKnowledgebaseArchiveCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                knowledgebaseId: 'kb-1',
                packageCode: '25C13087',
                process: true
            })
        )
    })

    it('exposes knowledgebase document creation through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof CreateKnowledgebaseDocumentsCommand) {
                return {
                    documents: [{ id: 'doc-1', name: 'reference.pdf', knowledgebaseId: 'kb-1' }],
                    processingStarted: true
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities
            ?.require(KnowledgebaseDocumentsRuntimeCapability)
            .createDocuments({
                knowledgebaseId: 'kb-1',
                documents: [
                    {
                        name: 'reference.pdf',
                        filePath: 'files/reference.pdf',
                        metadata: {
                            documentType: 'contract-reference-source'
                        }
                    }
                ],
                process: true
            })

        expect(result?.processingStarted).toBe(true)
        const command = commandBus.execute.mock.calls[0][0] as CreateKnowledgebaseDocumentsCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                knowledgebaseId: 'kb-1',
                process: true
            })
        )
    })

    it('reprocesses scoped knowledge documents with a replacement parser contract', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ReprocessKnowledgebaseDocumentsCommand) {
                return { documents: [{ id: 'doc-1', status: 'running', knowledgebaseId: 'kb-1' }] }
            }
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities
            ?.require(KnowledgebaseDocumentsRuntimeCapability)
            .reprocessDocuments({
                knowledgebaseId: 'kb-1',
                documentIds: ['doc-1'],
                parserConfig: { imageUnderstandingType: 'image-policy-v2' }
            })

        expect(result?.documents[0]?.status).toBe('running')
        const command = commandBus.execute.mock.calls[0][0] as ReprocessKnowledgebaseDocumentsCommand
        expect(command.input).toEqual({
            knowledgebaseId: 'kb-1',
            documentIds: ['doc-1'],
            parserConfig: { imageUnderstandingType: 'image-policy-v2' }
        })
    })

    it('exposes knowledgebase document deletion through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof DeleteKnowledgebaseDocumentsCommand) {
                return {
                    knowledgebaseId: 'kb-1',
                    documentIds: ['doc-1'],
                    deletedDocumentCount: 1,
                    missingDocumentIds: []
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities
            ?.require(KnowledgebaseDocumentsRuntimeCapability)
            .deleteDocuments({
                knowledgebaseId: 'kb-1',
                documentIds: ['doc-1']
            })

        expect(result?.deletedDocumentCount).toBe(1)
        const command = commandBus.execute.mock.calls[0][0] as DeleteKnowledgebaseDocumentsCommand
        expect(command.input).toEqual({
            knowledgebaseId: 'kb-1',
            documentIds: ['doc-1']
        })
    })

    it('uploads workspace files through the volume upload target', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ResolveAssistantFileAccessCommand) return resolveTestAssistantFileAccess(command)
            if (command instanceof UploadFileCommand) {
                return {
                    status: 'success',
                    destinations: [
                        {
                            kind: 'volume',
                            status: 'success',
                            path: 'files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx',
                            url: 'https://files.example/files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx',
                            metadata: {
                                filePath: 'files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx',
                                fileUrl:
                                    'https://files.example/files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx'
                            }
                        }
                    ]
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            catalog: 'xperts',
            scopeId: 'xpert-1',
            isolateByUser: false
        })
        const result = await runtime.capabilities?.require(WorkspaceFilesRuntimeCapability).uploadBuffer({
            tenantId: 'tenant-1',
            userId: 'user-1',
            catalog: 'xperts',
            xpertId: 'xpert-1',
            isolateByUser: false,
            folder: 'files/docx-editor/documents/doc-1/versions',
            fileName: 'v1-abcd1234.docx',
            originalName: 'contract.docx',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            buffer: Buffer.from('docx')
        })

        expect(result?.workspacePath).toBe('files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx')
        const command = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof UploadFileCommand
        )![0] as UploadFileCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                source: expect.objectContaining({
                    kind: 'buffer',
                    originalName: 'contract.docx'
                }),
                targets: [
                    expect.objectContaining({
                        kind: 'volume',
                        catalog: 'xperts',
                        xpertId: 'xpert-1',
                        isolateByUser: false,
                        folder: 'files/docx-editor/documents/doc-1/versions',
                        fileName: 'v1-abcd1234.docx'
                    })
                ]
            })
        )
    })

    it('registers workspace files for file understanding without creating storage files', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ResolveAssistantFileAccessCommand) return resolveTestAssistantFileAccess(command)
            if (command instanceof CreateWorkspaceFileAssetCommand) {
                return {
                    id: 'file-asset-1',
                    originalName: 'contract.docx',
                    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    size: 4,
                    workspacePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                    status: 'parsing',
                    parseStatus: 'queued',
                    purpose: 'chat_attachment',
                    parseMode: 'auto',
                    capabilities: ['workspace'],
                    metadata: {
                        workspace: {
                            catalog: 'xperts',
                            scopeId: 'xpert-1',
                            relativePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                            fileUrl: 'https://files.example/files/wechat/contract.docx',
                            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                            size: 4
                        }
                    }
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            catalog: 'xperts',
            scopeId: 'xpert-1',
            isolateByUser: false
        })
        const result = await runtime.capabilities?.require(WorkspaceFilesRuntimeCapability).understandFile({
            tenantId: 'tenant-1',
            userId: 'user-1',
            catalog: 'xperts',
            xpertId: 'xpert-1',
            isolateByUser: false,
            filePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
            originalName: 'contract.docx',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            size: 4,
            fileUrl: 'https://files.example/files/wechat/contract.docx',
            purpose: 'chat_attachment',
            parseMode: 'auto'
        })

        expect(result).toEqual(
            expect.objectContaining({
                id: 'file-asset-1',
                fileId: 'file-asset-1',
                fileAssetId: 'file-asset-1',
                filePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                workspacePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                originalName: 'contract.docx',
                mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                size: 4,
                catalog: 'xperts',
                scopeId: 'xpert-1',
                status: 'parsing',
                parseStatus: 'parsing'
            })
        )
        expect(result).not.toHaveProperty('storageFileId')
        const command = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof CreateWorkspaceFileAssetCommand
        )![0] as CreateWorkspaceFileAssetCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                catalog: 'xperts',
                xpertId: 'xpert-1',
                isolateByUser: false,
                filePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                originalName: 'contract.docx'
            })
        )
    })

    it('reads and deletes raw workspace file buffers', async () => {
        const relativePath = 'files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx'
        mkdirSync(join(volumeRoot, 'files/docx-editor/documents/doc-1/versions'), { recursive: true })
        writeFileSync(join(volumeRoot, relativePath), Buffer.from([0x50, 0x4b, 0x03, 0x04]))

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            catalog: 'xperts',
            scopeId: 'xpert-1',
            isolateByUser: false
        })
        const files = runtime.capabilities!.require(WorkspaceFilesRuntimeCapability)
        const result = await files.readBuffer({
            tenantId: 'tenant-1',
            catalog: 'xperts',
            xpertId: 'xpert-1',
            isolateByUser: false,
            filePath: relativePath
        })

        expect(result?.buffer).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
        expect(volumeClient.resolve).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant-1',
                catalog: 'xperts',
                xpertId: 'xpert-1',
                isolateByUser: false
            })
        )

        await files.deleteFile({
            tenantId: 'tenant-1',
            catalog: 'xperts',
            xpertId: 'xpert-1',
            isolateByUser: false,
            filePath: relativePath
        })

        expect(existsSync(join(volumeRoot, relativePath))).toBe(false)
        expect(commandBus.execute).toHaveBeenNthCalledWith(
            1,
            new ResolveAssistantFileAccessCommand('xpert-1', 'read', 'runtime')
        )
        expect(commandBus.execute).toHaveBeenNthCalledWith(
            2,
            new ResolveAssistantFileAccessCommand('xpert-1', 'delete', 'runtime')
        )
    })

    it('resolves sandbox workspace paths through scoped runtime workspace files', async () => {
        mkdirSync(join(volumeRoot, 'reports'), { recursive: true })
        writeFileSync(join(volumeRoot, 'reports/a.docx'), Buffer.from('docx'))

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            projectId: 'project-1',
            workspaceRoot: '/workspace'
        })
        const result = await runtime.capabilities
            ?.require(WorkspaceFilesRuntimeCapability)
            .readRuntimeBuffer('/workspace/reports/a.docx')

        expect(result?.buffer).toEqual(Buffer.from('docx'))
        expect(result?.filePath).toBe('reports/a.docx')
        expect(result?.workspacePath).toBe('/workspace/reports/a.docx')
        expect(result?.reference).toEqual(
            expect.objectContaining({
                source: 'platform.workspace.files',
                filePath: 'reports/a.docx',
                workspacePath: '/workspace/reports/a.docx',
                catalog: 'projects',
                scopeId: 'project-1',
                projectId: 'project-1'
            })
        )
        expect(volumeClient.resolve).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant-1',
                catalog: 'projects',
                projectId: 'project-1',
                userId: 'user-1'
            })
        )
    })

    it('uses the xpert scope for relative runtime workspace paths when no project is active', async () => {
        writeFileSync(join(volumeRoot, 'summary.txt'), Buffer.from('summary'))

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1'
        })
        const result = await runtime.capabilities
            ?.require(WorkspaceFilesRuntimeCapability)
            .readRuntimeBuffer('summary.txt')

        expect(result?.buffer.toString()).toBe('summary')
        expect(commandBus.execute).toHaveBeenCalledWith(
            new ResolveAssistantFileAccessCommand('xpert-1', 'read', 'runtime')
        )
        expect(result?.reference).toEqual(
            expect.objectContaining({
                catalog: 'xperts',
                scopeId: 'xpert-1',
                xpertId: 'xpert-1',
                isolateByUser: false
            })
        )
    })

    it('rejects unsafe runtime workspace paths before volume access', async () => {
        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            projectId: 'project-1',
            workspaceRoot: '/workspace'
        })
        const files = runtime.capabilities!.require(WorkspaceFilesRuntimeCapability)

        await expect(files.resolveRuntimeReference('../secret.txt')).rejects.toThrow('invalid workspace file path')
        await expect(files.resolveRuntimeReference('/workspace')).rejects.toThrow(
            'workspace file path must point to a file below the workspace root'
        )
        await expect(files.resolveRuntimeReference('/etc/passwd')).rejects.toThrow(
            'absolute workspace file path must be inside the runtime workspace root'
        )
        expect(volumeClient.resolve).not.toHaveBeenCalled()
    })

    it('writes runtime workspace buffers with inferred scope and returns a portable reference', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof UploadFileCommand) {
                return {
                    status: 'success',
                    destinations: [
                        {
                            kind: 'volume',
                            status: 'success',
                            path: 'exports/report.txt',
                            url: 'https://files.example/exports/report.txt',
                            metadata: {
                                fileUrl: 'https://files.example/exports/report.txt'
                            }
                        }
                    ]
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            projectId: 'project-1',
            workspaceRoot: '/workspace'
        })
        const result = await runtime.capabilities?.require(WorkspaceFilesRuntimeCapability).writeRuntimeBuffer({
            path: '/workspace/exports/report.txt',
            originalName: 'report.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('report')
        })

        expect(result?.reference).toEqual(
            expect.objectContaining({
                source: 'platform.workspace.files',
                filePath: 'exports/report.txt',
                workspacePath: '/workspace/exports/report.txt',
                catalog: 'projects',
                projectId: 'project-1'
            })
        )
        const command = commandBus.execute.mock.calls[0][0] as UploadFileCommand
        expect(command.input.targets[0]).toEqual(
            expect.objectContaining({
                catalog: 'projects',
                projectId: 'project-1',
                folder: 'exports',
                fileName: 'report.txt'
            })
        )
    })

    it('resolves file asset references through the runtime facade', async () => {
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof ResolveAuthorizedFileAssetQuery) {
                return {
                    asset: {
                        id: 'file-asset-1',
                        storageFileId: 'storage-1',
                        originalName: '合同.pdf',
                        mimeType: 'application/pdf',
                        size: 1024
                    },
                    storageFile: {
                        id: 'storage-1',
                        file: 'files/tenant-1/contract.pdf',
                        fileUrl: 'https://files.example/contract.pdf',
                        originalName: '合同.pdf',
                        mimetype: 'application/pdf',
                        size: 1024
                    }
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const file = await service
            .createScopedApi({ conversationId: 'conversation-1' })
            .capabilities?.require(FileRuntimeCapability)
            .resolveFile({
                fileAssetId: 'file-asset-1',
                storageFileId: 'storage-1',
                url: 'https://attacker.example/forged.pdf'
            })

        expect(file).toEqual(
            expect.objectContaining({
                id: 'file-asset-1',
                fileId: 'file-asset-1',
                fileAssetId: 'file-asset-1',
                storageFileId: 'storage-1',
                name: '合同.pdf',
                mimeType: 'application/pdf',
                url: 'https://files.example/contract.pdf',
                previewUrl: 'https://files.example/contract.pdf'
            })
        )
        expect(queryBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                input: {
                    locator: { fileAssetId: 'file-asset-1', storageFileId: 'storage-1' },
                    authority: { kind: 'conversation', conversationId: 'conversation-1' },
                    operation: 'read'
                }
            })
        )
    })

    it('resolves legacy storage references only through the owner-authorized fallback', async () => {
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof ResolveAuthorizedFileAssetQuery) {
                throw new ForbiddenException()
            }
            if (query instanceof GetOwnedStorageFileQuery) {
                return {
                    id: 'storage-legacy-1',
                    file: 'files/tenant-1/legacy.pdf',
                    fileUrl: 'https://files.example/legacy.pdf',
                    originalName: 'legacy.pdf',
                    mimetype: 'application/pdf',
                    size: 256
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const file = await service
            .createScopedApi({ conversationId: 'conversation-1' })
            .capabilities?.require(FileRuntimeCapability)
            .resolveFile({
                storageFileId: 'storage-legacy-1',
                url: 'https://attacker.example/forged.pdf'
            })

        expect(file).toEqual(
            expect.objectContaining({
                id: 'storage-legacy-1',
                storageFileId: 'storage-legacy-1',
                name: 'legacy.pdf',
                mimeType: 'application/pdf',
                url: 'https://files.example/legacy.pdf',
                previewUrl: 'https://files.example/legacy.pdf'
            })
        )
        expect(queryBus.execute).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ storageFileId: 'storage-legacy-1' })
        )
    })

    it('starts an assistant task through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    ...command.entity,
                    threadId: 'thread-1'
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return command.execution
            }
            if (command instanceof XpertChatCommand) {
                return of({ data: { event: 'done' } } as MessageEvent)
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(AssistantTaskRuntimeCapability).startTask({
            xpertId: 'assistant-1',
            agentKey: 'agent-main',
            taskId: 'task-1',
            conversationId: 'conversation-1',
            executionId: 'execution-1',
            projectId: 'project-1',
            prompt: '重新解析合同',
            files: [
                {
                    fileAssetId: 'file-asset-1',
                    storageFileId: 'storage-1',
                    name: '合同.pdf',
                    mimeType: 'application/pdf'
                }
            ],
            context: {
                source: 'test'
            },
            humanInput: {
                knowledgeFolders: { source: 'departments/sales/source' }
            }
        })

        expect(result).toEqual({
            status: 'running',
            taskId: 'task-1',
            conversationId: 'conversation-1',
            threadId: 'thread-1',
            executionId: 'execution-1',
            executorXpertId: 'assistant-1',
            executorAgentKey: 'agent-main'
        })
        const command = commandBus.execute.mock.calls[2][0] as XpertChatCommand
        expect(command.request).toEqual(
            expect.objectContaining({
                action: 'send',
                conversationId: 'conversation-1',
                message: expect.objectContaining({
                    input: expect.objectContaining({
                        input: '重新解析合同',
                        knowledgeFolders: { source: 'departments/sales/source' },
                        files: [
                            expect.objectContaining({
                                fileId: 'file-asset-1',
                                fileAssetId: 'file-asset-1',
                                storageFileId: 'storage-1'
                            })
                        ]
                    })
                })
            })
        )
        expect(command.options).toEqual(
            expect.objectContaining({
                xpertId: 'assistant-1',
                agentKey: 'agent-main',
                from: 'job',
                taskId: 'task-1',
                context: { source: 'test' },
                projectId: 'project-1',
                execution: { id: 'execution-1', metadata: { from: 'job', requesterXpertId: 'assistant-1' } },
                streamPersistence: {
                    transport: 'redis-stream',
                    threadId: 'thread-1',
                    runId: 'execution-1'
                }
            })
        )
        const conversationCommand = commandBus.execute.mock.calls[0][0] as ChatConversationUpsertCommand
        expect(conversationCommand.entity).toEqual(
            expect.objectContaining({
                id: 'conversation-1',
                createdById: 'user-1',
                options: { parameters: { input: '重新解析合同' } },
                taskId: 'task-1',
                xpertId: 'assistant-1',
                projectId: 'project-1',
                from: 'job'
            })
        )
        expect(conversationCommand.entity).not.toHaveProperty('status')
        const executionCommand = commandBus.execute.mock.calls[1][0] as XpertAgentExecutionUpsertCommand
        expect(executionCommand.execution).toEqual(
            expect.objectContaining({
                id: 'execution-1',
                xpertId: 'assistant-1',
                agentKey: 'agent-main',
                status: XpertAgentExecutionStatusEnum.RUNNING,
                threadId: 'thread-1'
            })
        )
    })

    it('starts a workbench task on the one directly bound official external Assistant', async () => {
        const requester = orchestratorFixture(['bom-assistant-1'])
        const executor = roleAssistantFixture('bom-assistant-1')
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof GetAccessiblePublishedXpertQuery) {
                return query.xpertId === requester.id ? requester : executor
            }
            if (query instanceof FindXpertQuery) {
                return query.conditions.id === requester.id ? requester : executor
            }
            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ChatConversationUpsertCommand) {
                return { ...command.entity, threadId: 'thread-external' }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) return command.execution
            if (command instanceof XpertChatCommand) return of({ data: { event: 'done' } } as MessageEvent)
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(AssistantTaskRuntimeCapability).startTask({
            xpertId: requester.id,
            agentKey: 'Agent_BomEngineer',
            target: {
                kind: 'external_assistant',
                requesterXpertId: requester.id,
                requesterAgentKey: 'Agent_LifecycleOrchestrator',
                expectation: {
                    pluginName: '@xpert-ai/plugin-bom-lifecycle',
                    templateKey: 'bom-lifecycle-bom-engineer',
                    agentKey: 'Agent_BomEngineer'
                }
            },
            prompt: '执行技术 BOM 草稿节点',
            correlation: {
                namespace: 'bom_lifecycle.flow_node',
                operationId: 'operation-1',
                subjectId: 'case-1',
                attributes: { nodeKey: 'technical-bom-draft' }
            }
        })

        expect(result).toMatchObject({
            status: 'running',
            executorXpertId: executor.id,
            executorAgentKey: 'Agent_BomEngineer',
            executorAssistantTemplateKey: 'bom-lifecycle-bom-engineer',
            executorAssistantTitle: 'BOM 工程助手（组织实例）',
            executorPublishedVersion: '10'
        })
        const conversation = commandBus.execute.mock.calls[0][0] as ChatConversationUpsertCommand
        expect(conversation.entity.xpertId).toBe(executor.id)
        const execution = commandBus.execute.mock.calls[1][0] as XpertAgentExecutionUpsertCommand
        expect(execution.execution).toEqual(
            expect.objectContaining({
                xpertId: executor.id,
                agentKey: 'Agent_BomEngineer',
                metadata: expect.objectContaining({
                    requesterXpertId: requester.id,
                    correlation: expect.objectContaining({ operationId: 'operation-1', subjectId: 'case-1' })
                })
            })
        )
        const chat = commandBus.execute.mock.calls[2][0] as XpertChatCommand
        expect(chat.options).toEqual(expect.objectContaining({ xpertId: executor.id, agentKey: 'Agent_BomEngineer' }))
    })

    it.each([
        ['assistant_binding_missing', [], []],
        [
            'assistant_binding_ambiguous',
            ['bom-assistant-1', 'bom-assistant-2'],
            [roleAssistantFixture('bom-assistant-1'), roleAssistantFixture('bom-assistant-2')]
        ],
        [
            'assistant_binding_incompatible',
            ['bom-assistant-1'],
            [roleAssistantFixture('bom-assistant-1', { templateKey: 'bom-lifecycle-commercial-engineer' })]
        ],
        ['assistant_unpublished', ['bom-assistant-1'], [roleAssistantFixture('bom-assistant-1', { published: false })]],
        [
            'assistant_binding_incompatible',
            ['bom-assistant-1'],
            [roleAssistantFixture('bom-assistant-1', { organizationId: 'org-2' })]
        ]
    ])('rejects external Assistant target with %s', async (expectedCode, targetIds, candidates) => {
        const requester = orchestratorFixture(targetIds)
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (!(query instanceof FindXpertQuery)) throw new Error(`Unexpected query: ${query?.constructor?.name}`)
            if (query.conditions.id === requester.id) return requester
            const candidate = candidates.find((value) => value.id === query.conditions.id)
            if (!candidate) throw new Error('not found')
            return candidate
        })

        await expect(
            service.api.capabilities?.require(AssistantTaskRuntimeCapability).startTask({
                xpertId: requester.id,
                agentKey: 'Agent_BomEngineer',
                target: {
                    kind: 'external_assistant',
                    requesterXpertId: requester.id,
                    requesterAgentKey: 'Agent_LifecycleOrchestrator',
                    expectation: {
                        pluginName: '@xpert-ai/plugin-bom-lifecycle',
                        templateKey: 'bom-lifecycle-bom-engineer',
                        agentKey: 'Agent_BomEngineer'
                    }
                },
                prompt: '执行节点'
            })
        ).rejects.toThrow(expectedCode)
        expect(commandBus.execute).not.toHaveBeenCalled()
    })

    it('lists only correlated executions from currently bound external Assistants', async () => {
        const requester = orchestratorFixture(['bom-assistant-1'])
        const executor = roleAssistantFixture('bom-assistant-1')
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof FindXpertQuery) {
                return query.conditions.id === requester.id ? requester : executor
            }
            if (query instanceof FindAgentExecutionsQuery) {
                return {
                    items: [
                        {
                            id: 'execution-correlated',
                            xpertId: executor.id,
                            agentKey: undefined,
                            parentId: 'execution-parent',
                            threadId: 'thread-correlated',
                            status: XpertAgentExecutionStatusEnum.SUCCESS,
                            createdAt: new Date('2026-08-28T08:00:00Z'),
                            updatedAt: new Date('2026-08-28T08:05:00Z'),
                            inputs: {
                                flowExecution: JSON.stringify({
                                    contractVersion: 'flow-node-execution@1',
                                    caseId: 'case-1',
                                    flowTemplateKey: 'full_lifecycle',
                                    flowTemplateVersion: 3,
                                    nodeKey: 'technical-bom-draft',
                                    expectedCaseRevision: 4,
                                    flowRouteRevision: 1,
                                    operationId: 'operation-correlated'
                                }),
                                executionCorrelation: JSON.stringify({
                                    namespace: 'bom_lifecycle.flow_node',
                                    operationId: 'operation-correlated',
                                    subjectId: 'case-1'
                                })
                            },
                            metadata: {
                                requesterXpertId: requester.id
                            }
                        },
                        {
                            id: 'execution-unrelated',
                            xpertId: executor.id,
                            status: XpertAgentExecutionStatusEnum.SUCCESS,
                            metadata: { requesterXpertId: 'other-orchestrator' }
                        }
                    ]
                }
            }
            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const result = await service.api.capabilities
            ?.require(AssistantTaskRuntimeCapability)
            .listCorrelatedExecutions?.({
                requesterXpertId: requester.id,
                requesterAgentKey: 'Agent_LifecycleOrchestrator',
                namespace: 'bom_lifecycle.flow_node',
                subjectId: 'case-1'
            })

        expect(result).toEqual([
            expect.objectContaining({
                operationId: 'operation-correlated',
                subjectId: 'case-1',
                status: 'succeeded',
                executionId: 'execution-correlated',
                parentExecutionId: 'execution-parent',
                executorXpertId: executor.id,
                executorAgentKey: 'Agent_BomEngineer',
                executorAssistantTemplateKey: 'bom-lifecycle-bom-engineer',
                executorAssistantTitle: 'BOM 工程助手（组织实例）',
                executorPublishedVersion: '10',
                attributes: expect.objectContaining({
                    contractVersion: 'flow-node-execution@1',
                    flowTemplateKey: 'full_lifecycle',
                    flowTemplateVersion: 3,
                    nodeKey: 'technical-bom-draft',
                    expectedCaseRevision: 4,
                    flowRouteRevision: 1
                })
            })
        ])
    })

    it('does not write a generated assistant task id into chat conversation taskId', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ChatConversationUpsertCommand) {
                return {
                    ...command.entity,
                    threadId: 'thread-generated'
                }
            }
            if (command instanceof XpertAgentExecutionUpsertCommand) {
                return command.execution
            }
            if (command instanceof XpertChatCommand) {
                return of({ data: { event: 'done' } } as MessageEvent)
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(AssistantTaskRuntimeCapability).startTask({
            xpertId: 'assistant-1',
            prompt: '处理图纸抽取任务'
        })

        expect(result).toEqual(expect.objectContaining({ status: 'running', taskId: expect.any(String) }))
        const conversationCommand = commandBus.execute.mock.calls[0][0] as ChatConversationUpsertCommand
        expect(conversationCommand.entity).not.toHaveProperty('taskId')
        const command = commandBus.execute.mock.calls[2][0] as XpertChatCommand
        expect(command.request).toEqual(
            expect.objectContaining({
                message: expect.objectContaining({
                    clientMessageId: `assistant-task:${result?.taskId}`,
                    input: expect.objectContaining({})
                })
            })
        )
        expect(command.options).toEqual(
            expect.objectContaining({
                xpertId: 'assistant-1',
                from: 'job'
            })
        )
        expect(command.options).not.toHaveProperty('taskId')
    })

    it('checks assistant task status from the chat conversation thread', async () => {
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof GetChatConversationQuery) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    xpertId: 'assistant-1',
                    status: 'idle'
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(AssistantTaskRuntimeCapability).getTaskStatus?.({
            threadId: 'thread-1',
            xpertId: 'assistant-1'
        })

        expect(result).toEqual(
            expect.objectContaining({
                status: 'succeeded',
                conversationId: 'conversation-1',
                threadId: 'thread-1'
            })
        )
        const query = queryBus.execute.mock.calls[0][0] as GetChatConversationQuery
        expect(query.conditions).toEqual({
            threadId: 'thread-1',
            xpertId: 'assistant-1'
        })
    })

    it('cancels an assistant task through the runtime facade', async () => {
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof CancelConversationCommand) {
                return { canceledExecutionIds: ['execution-1'] }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(AssistantTaskRuntimeCapability).cancelTask?.({
            conversationId: 'conversation-1',
            threadId: 'thread-1',
            executionId: 'execution-1'
        })

        expect(result).toEqual({ canceledExecutionIds: ['execution-1'] })
        const command = commandBus.execute.mock.calls[0][0] as CancelConversationCommand
        expect(command.input).toEqual({
            conversationId: 'conversation-1',
            threadId: 'thread-1',
            executionId: 'execution-1'
        })
    })

    it('prefers the persisted execution status over the conversation status', async () => {
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof XpertAgentExecutionOneQuery) {
                return {
                    id: 'execution-1',
                    threadId: 'thread-1',
                    status: XpertAgentExecutionStatusEnum.ERROR,
                    error: 'safe failure summary'
                }
            }
            if (query instanceof GetChatConversationQuery) {
                return {
                    id: 'conversation-1',
                    threadId: 'thread-1',
                    status: 'idle'
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const result = await service.api.capabilities?.require(AssistantTaskRuntimeCapability).getTaskStatus?.({
            executionId: 'execution-1',
            conversationId: 'conversation-1'
        })

        expect(result).toEqual({
            control: expect.objectContaining({ state: 'unknown', subject: { kind: 'execution', id: 'execution-1' } }),
            status: 'failed',
            taskId: undefined,
            executionId: 'execution-1',
            conversationId: 'conversation-1',
            threadId: 'thread-1',
            errorMessage: 'safe failure summary'
        })
    })
})

function orchestratorFixture(targetIds: string[]) {
    return {
        id: 'orchestrator-1',
        name: 'orchestrator',
        title: 'BOM 全流程协同助手',
        organizationId: 'org-1',
        active: true,
        version: '40',
        agent: { key: 'Agent_LifecycleOrchestrator' },
        graph: {
            nodes: [
                { type: 'agent', key: 'Agent_LifecycleOrchestrator' },
                ...targetIds.map((key) => ({ type: 'xpert', key }))
            ],
            connections: targetIds.map((to) => ({
                type: 'xpert',
                from: 'Agent_LifecycleOrchestrator',
                to,
                required: true
            }))
        }
    } as any
}

function roleAssistantFixture(
    id: string,
    overrides: { templateKey?: string; published?: boolean; organizationId?: string } = {}
) {
    const templateKey = overrides.templateKey ?? 'bom-lifecycle-bom-engineer'
    return {
        id,
        name: templateKey,
        title: 'BOM 工程助手（组织实例）',
        organizationId: overrides.organizationId ?? 'org-1',
        workspaceId: 'executor-workspace',
        active: true,
        version: '10',
        agent: { key: 'Agent_BomEngineer' },
        publishAt: overrides.published === false ? null : new Date('2026-08-28T08:00:00Z'),
        graph: overrides.published === false ? null : { nodes: [], connections: [] },
        options: {
            templateSource: {
                templateId: `@xpert-ai/plugin-bom-lifecycle:${templateKey}`,
                templateKey,
                pluginName: '@xpert-ai/plugin-bom-lifecycle'
            }
        }
    } as any
}

function createTestVolumeHandle(scope: Record<string, unknown>, root: string) {
    return {
        scope,
        serverRoot: root,
        hostRoot: root,
        publicBaseUrl: 'https://files.example',
        exposesDirectFileUrls: () => true,
        path: (relativePath?: string | null) => join(root, normalizeTestRelativePath(relativePath)),
        publicUrl: (relativePath?: string | null) =>
            ['https://files.example', normalizeTestRelativePath(relativePath)].filter(Boolean).join('/'),
        ensureRoot: async () => createTestVolumeHandle(scope, root)
    }
}

function normalizeTestRelativePath(relativePath?: string | null) {
    return (relativePath ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
}
