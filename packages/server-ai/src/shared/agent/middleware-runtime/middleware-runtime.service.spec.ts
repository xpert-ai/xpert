import { useMiddlewareRuntimeFixture } from './middleware-runtime.test-fixture'
import { ChatMessageEventTypeEnum, XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import {
    ActorTokenRuntimeCapability,
    AssistantTaskRuntimeCapability,
    createRuntimeCapability,
    KnowledgebaseDocumentsRuntimeCapability,
    KnowledgeDocumentVisualAssetsRuntimeCapability,
    KnowledgebaseProvisioningRuntimeCapability,
    ProjectProvisioningRuntimeCapability,
    KnowledgebaseRuntimeCapability,
    RequestContext,
    ArtifactsRuntimeCapability,
    WorkspaceFilesRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import { ConnectorRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { GetChatConversationQuery } from '../../../chat-conversation/queries/conversation-get.query'
import { CreateKnowledgebaseFolderCommand, MoveKnowledgebaseDocumentCommand } from '../../../knowledgebase/commands'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands/upsert.command'
import { XpertAgentExecutionOneQuery } from '../../../xpert-agent-execution/queries/get-one.query'

describe('RuntimeService core', () => {
    const fixture = useMiddlewareRuntimeFixture()

    it('inherits platform capabilities in every scoped runtime', () => {
        const { platformCapabilities, service } = fixture()
        const capability = createRuntimeCapability<{ source: string }>('test.platform-capability')
        const implementation = { source: 'platform' }
        platformCapabilities.register(capability, implementation)

        expect(service.api.capabilities?.require(capability)).toBe(implementation)
        expect(service.createScopedApi({ tenantId: 'tenant-1' }).capabilities?.require(capability)).toBe(implementation)
    })

    it('shares the platform domain providers across distinct Agent executions', () => {
        const { service, platformCapabilities } = fixture()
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
        const { service } = fixture()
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
        } as never)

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

    it('registers the connector runtime capability', async () => {
        const { service } = fixture()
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
        const { connectors, service } = fixture()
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
        const { service, visualAssetsRuntime } = fixture()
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
        const { service, visualAssetsRuntime } = fixture()
        expect(service.api.capabilities?.has(WorkspaceFilesRuntimeCapability)).toBe(false)
        expect(service.api.capabilities?.has(KnowledgeDocumentVisualAssetsRuntimeCapability)).toBe(false)
        expect(visualAssetsRuntime.createScopedApi).not.toHaveBeenCalled()
    })

    it('registers the actor token runtime capability with scoped act context', async () => {
        const { service, actorTokenProvider } = fixture()
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'user-1',
            tenantId: 'tenant-1'
        })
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
        const { service, artifacts } = fixture()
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

    it('wraps workflow node execution and preserves start/end lifecycle events', async () => {
        const { commandBus, queryBus, modelRuntime } = fixture()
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

        const result = await modelRuntime.wrapWorkflowNodeExecution(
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
                } as never,
                subscriber: subscriber as never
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
        const { commandBus, queryBus, modelRuntime } = fixture()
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
            modelRuntime.wrapWorkflowNodeExecution(
                async () => {
                    throw new Error('boom')
                },
                {
                    execution: {
                        category: 'workflow',
                        type: 'middleware',
                        title: 'Failing Middleware'
                    } as never,
                    subscriber: subscriber as never,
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

    it('exposes idempotent folder creation and governed document moves through the runtime facade', async () => {
        const { commandBus, service } = fixture()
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

    it('prefers the persisted execution status over the conversation status', async () => {
        const { queryBus, service } = fixture()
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
