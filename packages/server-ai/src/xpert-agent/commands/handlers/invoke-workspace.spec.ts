import { createInvokeHarness } from './invoke.test-fixture'
import { Subscriber } from 'rxjs'
import { CompileGraphCommand } from '../compile-graph.command'
import { XpertAgentInvokeCommand } from '../invoke.command'
import { SandboxAcquireBackendCommand } from '../../../sandbox/commands'
import { InitializeAssistantTemplateFilesCommand } from '../../../xpert/assistant-files/commands/index'

describe('unified workspace preparation at the Agent invocation boundary', () => {
    afterEach(() => {
        jest.restoreAllMocks()
        jest.clearAllMocks()
    })

    it.each([undefined, 'project'])(
        'retains file scope and acquires the selected environment (project: %s)',
        async (projectId) => {
            const { handler, commandBus, workAreaResolver } = createInvokeHarness()
            const reachedGraph = new Error('Graph compilation reached')
            commandBus.execute.mockImplementation(async (command) => {
                if (command instanceof InitializeAssistantTemplateFilesCommand) return
                if (command instanceof SandboxAcquireBackendCommand)
                    return { provider: 'docker-sandbox', environmentId: 'existing-environment' }
                if (command instanceof CompileGraphCommand) throw reachedGraph
                throw new Error('Unexpected command')
            })
            await expect(
                handler.execute(
                    new XpertAgentInvokeCommand(
                        {},
                        'primary',
                        {
                            id: 'assistant',
                            workspaceDataScope: 'user',
                            features: {
                                opener: { enabled: false, message: '', questions: [] },
                                suggestion: { enabled: false, prompt: '' },
                                textToSpeech: { enabled: false },
                                speechToText: { enabled: false },
                                sandbox: { enabled: true, provider: 'docker-sandbox' }
                            },
                            options: {
                                templateDefinition: {
                                    schemaVersion: 2,
                                    manifest: { schemaVersion: 2, version: '1', files: { scope: 'user', entries: [] } }
                                }
                            }
                        },
                        {
                            isDraft: false,
                            projectId,
                            sandboxEnvironmentId: 'existing-environment',
                            thread_id: 'thread',
                            rootExecutionId: 'execution',
                            execution: { id: 'execution', threadId: 'thread' },
                            subscriber: new Subscriber<MessageEvent>(),
                            store: null
                        }
                    )
                )
            ).rejects.toBe(reachedGraph)
            const commands = commandBus.execute.mock.calls.map(([command]) => command)
            const acquisitions = commands.filter((command) => command instanceof SandboxAcquireBackendCommand)
            expect(acquisitions).toHaveLength(1)
            expect(acquisitions[0].params).toMatchObject({
                environmentId: 'existing-environment',
                workFor: { type: 'environment', id: 'existing-environment' }
            })
            expect(commands.filter((command) => command instanceof InitializeAssistantTemplateFilesCommand)).toEqual(
                projectId ? [] : [new InitializeAssistantTemplateFilesCommand('assistant', 'runtime')]
            )
            expect(workAreaResolver.resolve).toHaveBeenCalledWith(
                expect.objectContaining({
                    xpertId: 'assistant',
                    workspaceDataScope: 'user',
                    projectId,
                    environmentId: 'existing-environment'
                })
            )
        }
    )
})
