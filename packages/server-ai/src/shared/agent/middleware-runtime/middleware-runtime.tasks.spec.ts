import { useMiddlewareRuntimeFixture } from './middleware-runtime.test-fixture'
import { GetAccessiblePublishedXpertQuery } from '../../../xpert/published-agent/get-accessible-published-xpert.query'
import {
    IXpert,
    IWFNMiddleware,
    WorkflowNodeTypeEnum,
    XpertTypeEnum,
    XpertAgentExecutionStatusEnum
} from '@xpert-ai/contracts'
import { AssistantTaskRuntimeCapability, CancelConversationCommand } from '@xpert-ai/plugin-sdk'
import { of } from 'rxjs'
import { GetChatConversationQuery } from '../../../chat-conversation/queries/conversation-get.query'
import { ChatConversationUpsertCommand } from '../../../chat-conversation/commands/upsert.command'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands/upsert.command'
import { FindAgentExecutionsQuery } from '../../../xpert-agent-execution/queries/find.query'
import { XpertChatCommand } from '../../../xpert/commands/chat.command'
import { ResolveRuntimeSkillPackagesQuery } from '../../../skill-package/queries/resolve-runtime-skill-packages.query'

describe('AgentMiddlewareRuntimeService tasks', () => {
    const fixture = useMiddlewareRuntimeFixture()

    it('passes host-validated portable skill selections into Assistant Task chat runs', async () => {
        const { assistantTaskRuntime, commandBus, service } = fixture()
        const commands: unknown[] = []
        const selectedSkillRefs = [
            {
                pluginName: '@acme/plugin-example-app',
                componentKey: 'outline-planning'
            }
        ]
        jest.spyOn(
            assistantTaskRuntime as unknown as {
                resolveAssistantTaskSkillSelection: (typeof assistantTaskRuntime)['resolveAssistantTaskSkillSelection']
            },
            'resolveAssistantTaskSkillSelection'
        ).mockResolvedValue({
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

        expect(assistantTaskRuntime['resolveAssistantTaskSkillSelection']).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'xpert-1', workspaceId: 'workspace-1' }),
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
        const { assistantTaskRuntime, commandBus, service } = fixture()
        const commands: unknown[] = []
        const selectedSkillRefs = [
            {
                pluginName: '@acme/plugin-example-app',
                componentKey: 'chapter-authoring'
            }
        ]
        jest.spyOn(
            assistantTaskRuntime as unknown as {
                resolveAssistantTaskSkillSelection: (typeof assistantTaskRuntime)['resolveAssistantTaskSkillSelection']
            },
            'resolveAssistantTaskSkillSelection'
        ).mockResolvedValue({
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
        const { queryBus, assistantTaskRuntime } = fixture()
        const skillsMiddleware: IWFNMiddleware = {
            id: 'middleware-skills',
            key: 'Middleware_Skills',
            type: WorkflowNodeTypeEnum.MIDDLEWARE,
            provider: 'skillsMiddleware',
            options: { skills: ['skill-outline-1'] }
        }
        const xpert: IXpert = {
            id: 'xpert-1',
            slug: 'skills-assistant',
            name: 'Skills Assistant',
            type: XpertTypeEnum.Agent,
            workspaceId: 'workspace-1',
            agent: { key: 'Agent_Outline' },
            agents: [],
            graph: {
                nodes: [
                    {
                        key: 'Middleware_Skills',
                        type: 'workflow',
                        position: { x: 0, y: 0 },
                        entity: skillsMiddleware
                    }
                ],
                connections: [
                    {
                        type: 'workflow',
                        key: 'outline-skills',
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
            assistantTaskRuntime['resolveAssistantTaskSkillSelection'](xpert, 'Agent_Outline', [
                { pluginName: '@acme/plugin-example-app', componentKey: 'outline-planning' }
            ])
        ).resolves.toEqual({ workspaceId: 'workspace-1', skillIds: ['skill-outline-1'] })
        await expect(
            assistantTaskRuntime['resolveAssistantTaskSkillSelection'](xpert, 'Agent_Outline', [
                { pluginName: '@acme/plugin-example-app', componentKey: 'service' }
            ])
        ).rejects.toThrow(/not directly connected/)
    })

    it('starts an assistant task through the runtime facade', async () => {
        const { commandBus, service } = fixture()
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
        const { queryBus, commandBus, service } = fixture()
        const requester = orchestratorFixture(['bom-assistant-1'])
        const executor = roleAssistantFixture('bom-assistant-1')
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof GetAccessiblePublishedXpertQuery) {
                return query.xpertId === requester.id ? requester : executor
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
        const { queryBus, service, commandBus } = fixture()
        const requester = orchestratorFixture(targetIds)
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (!(query instanceof GetAccessiblePublishedXpertQuery))
                throw new Error(`Unexpected query: ${query?.constructor?.name}`)
            if (query.xpertId === requester.id) return requester
            const candidate = candidates.find((value) => value.id === query.xpertId)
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
        const { queryBus, service } = fixture()
        const requester = orchestratorFixture(['bom-assistant-1'])
        const executor = roleAssistantFixture('bom-assistant-1')
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof GetAccessiblePublishedXpertQuery) {
                return query.xpertId === requester.id ? requester : executor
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
        const { commandBus, service } = fixture()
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
        const { queryBus, service } = fixture()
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
        const { commandBus, service } = fixture()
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
})

function orchestratorFixture(targetIds: string[]): IXpert {
    return {
        id: 'orchestrator-1',
        name: 'orchestrator',
        slug: 'orchestrator',
        type: XpertTypeEnum.Agent,
        title: 'BOM 全流程协同助手',
        organizationId: 'org-1',
        active: true,
        version: '40',
        agent: { key: 'Agent_LifecycleOrchestrator' },
        graph: {
            nodes: [
                {
                    type: 'agent',
                    key: 'Agent_LifecycleOrchestrator',
                    position: { x: 0, y: 0 },
                    entity: { key: 'Agent_LifecycleOrchestrator' }
                },
                ...targetIds.map((key) => ({
                    type: 'xpert' as const,
                    key,
                    position: { x: 0, y: 0 },
                    entity: roleAssistantFixture(key)
                }))
            ],
            connections: targetIds.map((to) => ({
                type: 'xpert',
                key: `orchestrator-${to}`,
                from: 'Agent_LifecycleOrchestrator',
                to,
                required: true
            }))
        }
    }
}

function roleAssistantFixture(
    id: string,
    overrides: { templateKey?: string; published?: boolean; organizationId?: string } = {}
): IXpert {
    const templateKey = overrides.templateKey ?? 'bom-lifecycle-bom-engineer'
    return {
        id,
        name: templateKey,
        slug: templateKey,
        type: XpertTypeEnum.Agent,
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
    }
}
