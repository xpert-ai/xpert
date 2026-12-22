import { legacyThreadGraphRevision } from '../../../chat-conversation/thread-graph-revision'

jest.mock('../../../xpert-project/services/conversation-project.service', () => ({
    ConversationProjectService: class {}
}))
jest.mock('../../../desktop-shell/desktop-shell-auth.service', () => ({ DesktopShellAuthService: class {} }))
jest.mock('../../../chat-conversation/conversation-thread.service', () => ({ ChatConversationThreadService: class {} }))
jest.mock('../../../shared/stream/', () => jest.requireActual('../../../shared/stream/run-stream-payload'))

jest.mock('../../../chat-conversation/thread-run-control.service', () => ({
    ThreadRunControlService: class {},
    threadGraphRevision: () => 'graph-v1',
    threadControlConflict: (_key: string, message: string) =>
        new (jest.requireActual('@nestjs/common').ConflictException)(message)
}))

jest.mock('../../../environment', () => {
    const actual = jest.requireActual('../../../environment/utils')

    return {
        EnvironmentService: class EnvironmentService {},
        getContextEnvState: actual.getContextEnvState,
        mergeEnvironmentWithEnvState: actual.mergeEnvironmentWithEnvState,
        mergeRuntimeContextWithEnv: actual.mergeRuntimeContextWithEnv
    }
})

jest.mock('../../../xpert', () => ({
    PublishedXpertAccessService: class PublishedXpertAccessService {},
    XpertPrincipalService: class XpertPrincipalService {}
}))

jest.mock('../../../xpert-project', () => ({
    XpertProjectService: class XpertProjectService {}
}))

jest.mock('@xpert-ai/contracts', () => {
    const actual = jest.requireActual('@xpert-ai/contracts')

    return {
        ...actual,
        RequestScopeLevel: {
            TENANT: 'tenant',
            ORGANIZATION: 'organization'
        }
    }
})

jest.mock('@xpert-ai/plugin-sdk', () => {
    const actual = jest.requireActual('@xpert-ai/plugin-sdk')

    return {
        ...actual,
        RequestContext: {
            hasPermission: jest.fn(() => true),
            currentApiKey: jest.fn(),
            currentApiPrincipal: jest.fn(),
            currentRequest: jest.fn(),
            currentUser: jest.fn(),
            currentUserId: jest.fn(),
            isOrganizationScope: jest.fn()
        }
    }
})

import { EMPTY, of } from 'rxjs'
import { ChatMessageEventTypeEnum, ChatMessageTypeEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { hydrateSendRequestHumanInput } from '../../../shared/agent/human-input'
import { ChatConversationBindXpertCommand } from '../../../chat-conversation/commands/bind-xpert.command'
import { ChatConversationUpsertCommand } from '../../../chat-conversation/commands/upsert.command'
import { AssertChatConversationAccessQuery } from '../../../chat-conversation/queries/conversation-assert-access.query'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands/upsert.command'
import { AssertXpertAgentExecutionAccessQuery } from '../../../xpert-agent-execution/queries'
import { XpertChatCommand } from '../../../xpert/commands/chat.command'
import { resolveAssistantForRequest } from '../../assistant-request-context'
import { normalizeRunStreamMessage, RunCreateStreamHandler, validateRunCreateInput } from './run-create-stream.handler'

const conversation = {
    id: 'conversation-1'
} as any

describe('hydrateSendRequestHumanInput', () => {
    it('hydrates reference-only send payloads into both message and human state', () => {
        const referenceText = ['const region = "cn"', 'const workspace = "workspace-1"'].join('\n')

        expect(
            hydrateSendRequestHumanInput({
                action: 'send',
                message: {
                    input: {
                        input: '',
                        references: [
                            {
                                path: 'src/example.ts',
                                startLine: 10,
                                endLine: 11,
                                text: referenceText,
                                taskId: 'task-1'
                            }
                        ]
                    }
                },
                state: {
                    human: {
                        input: ''
                    }
                }
            })
        ).toEqual({
            action: 'send',
            message: {
                input: {
                    input: `Referenced code:\n[src/example.ts:10-11]\n\`\`\`\n${referenceText}\n\`\`\``,
                    references: [
                        {
                            path: 'src/example.ts',
                            startLine: 10,
                            endLine: 11,
                            text: referenceText,
                            taskId: 'task-1'
                        }
                    ]
                }
            },
            state: {
                human: {
                    input: `Referenced code:\n[src/example.ts:10-11]\n\`\`\`\n${referenceText}\n\`\`\``,
                    references: [
                        {
                            path: 'src/example.ts',
                            startLine: 10,
                            endLine: 11,
                            text: referenceText,
                            taskId: 'task-1'
                        }
                    ]
                }
            }
        })
    })

    it('appends structured quote references when the sender requests platform composition', () => {
        expect(
            hydrateSendRequestHumanInput({
                action: 'send',
                message: {
                    input: {
                        input: 'Summarize the discussion.',
                        referenceComposition: 'compose',
                        references: [
                            {
                                type: 'quote',
                                text: 'The pipeline failed because the sandbox volume was missing.',
                                source: 'Assistant',
                                messageId: 'message-2'
                            }
                        ]
                    }
                }
            })
        ).toEqual({
            action: 'send',
            message: {
                input: {
                    input: 'Summarize the discussion.\n\nReferenced content:\n[Assistant]\n> The pipeline failed because the sandbox volume was missing.',
                    referenceComposition: 'compose',
                    references: [
                        {
                            type: 'quote',
                            text: 'The pipeline failed because the sandbox volume was missing.',
                            source: 'Assistant',
                            messageId: 'message-2'
                        }
                    ]
                }
            }
        })
    })

    it('preserves an existing human reference array when synthesizing input', () => {
        const result = hydrateSendRequestHumanInput({
            action: 'send',
            message: {
                input: {
                    input: '',
                    references: [
                        {
                            path: 'src/example.ts',
                            startLine: 3,
                            endLine: 3,
                            text: 'const answer = 42'
                        }
                    ]
                }
            },
            state: {
                human: {
                    input: '',
                    references: [
                        {
                            path: 'src/existing.ts',
                            startLine: 1,
                            endLine: 1,
                            text: 'keep me'
                        }
                    ]
                }
            }
        })

        expect(result).toMatchObject({
            state: {
                human: {
                    references: [
                        {
                            path: 'src/existing.ts',
                            startLine: 1,
                            endLine: 1,
                            text: 'keep me'
                        }
                    ]
                }
            }
        })
    })

    it('keeps an explicit input untouched when references are present but composition was not requested', () => {
        expect(
            hydrateSendRequestHumanInput({
                action: 'send',
                message: {
                    input: {
                        input: 'Keep this exactly as-is.',
                        references: [
                            {
                                type: 'quote',
                                text: 'Do not duplicate me.',
                                source: 'Assistant'
                            }
                        ]
                    }
                }
            })
        ).toEqual({
            action: 'send',
            message: {
                input: {
                    input: 'Keep this exactly as-is.',
                    references: [
                        {
                            type: 'quote',
                            text: 'Do not duplicate me.',
                            source: 'Assistant'
                        }
                    ]
                }
            }
        })
    })
})

describe('normalizeRunStreamMessage', () => {
    it('serializes ON_AGENT_END payloads through the execution summary DTO', () => {
        const message = {
            data: {
                type: ChatMessageTypeEnum.EVENT,
                event: ChatMessageEventTypeEnum.ON_AGENT_END,
                data: {
                    id: 'execution-1',
                    agentKey: 'agent-1',
                    title: 'Middleware Name',
                    status: 'error',
                    error: 'model failed',
                    elapsedTime: 123,
                    tokens: 42,
                    totalTokens: 64,
                    embedTokens: 3,
                    inputTokens: 40,
                    outputTokens: 21,
                    totalPrice: '0.1000000',
                    currency: 'USD',
                    chargedPoints: 0.75,
                    metadata: {
                        provider: 'openai',
                        model: 'gpt-test'
                    },
                    responseLatency: 1.25,
                    parentId: 'parent-execution-1',
                    xpertId: 'xpert-1',
                    inputs: {
                        human: {
                            input: 'large prompt'
                        }
                    },
                    outputs: {
                        output: 'large answer'
                    },
                    messages: [
                        {
                            type: 'human',
                            data: {
                                content: 'large human message'
                            }
                        }
                    ],
                    subExecutions: [
                        {
                            id: 'sub-1',
                            agentKey: 'agent-2',
                            messages: [{ type: 'ai', data: { content: 'nested message' } }],
                            subExecutions: [
                                {
                                    id: 'sub-2',
                                    messages: [{ type: 'ai', data: { content: 'deep message' } }]
                                }
                            ]
                        }
                    ],
                    createdBy: {
                        id: 'user-1'
                    },
                    xpert: {
                        id: 'xpert-1',
                        title: 'Xpert'
                    },
                    agent: {
                        key: 'agent-1',
                        title: 'Agent'
                    },
                    optional: null
                }
            }
        } as MessageEvent

        const normalized = normalizeRunStreamMessage(message)

        expect(normalized.data.data).toEqual({
            id: 'execution-1',
            agentKey: 'agent-1',
            title: 'Middleware Name',
            status: 'error',
            error: 'model failed',
            elapsedTime: 123,
            tokens: 42,
            totalTokens: 64,
            embedTokens: 3,
            inputTokens: 40,
            outputTokens: 21,
            chargedPoints: 0.75,
            metadata: {
                provider: 'openai',
                model: 'gpt-test'
            },
            responseLatency: 1.25,
            parentId: 'parent-execution-1',
            xpertId: 'xpert-1'
        })
        expect(normalized.data.data).not.toHaveProperty('inputs')
        expect(normalized.data.data).not.toHaveProperty('outputs')
        expect(normalized.data.data).not.toHaveProperty('messages')
        expect(normalized.data.data).not.toHaveProperty('subExecutions')
        expect(normalized.data.data).not.toHaveProperty('createdBy')
        expect(normalized.data.data).not.toHaveProperty('xpert')
        expect(normalized.data.data).not.toHaveProperty('agent')
        expect(JSON.stringify(normalized.data)).not.toContain('optional')
    })

    it('serializes ON_MESSAGE_END payloads through the message lifecycle DTO', () => {
        const message = {
            data: {
                type: ChatMessageTypeEnum.EVENT,
                event: ChatMessageEventTypeEnum.ON_MESSAGE_END,
                data: {
                    id: 'message-1',
                    conversationId: 'conversation-1',
                    executionId: 'execution-1',
                    role: 'ai',
                    status: 'error',
                    error: 'tool failed',
                    content: [{ type: 'text', text: 'large content' }],
                    parent: {
                        id: 'parent-message-1',
                        content: 'large human prompt'
                    },
                    tenant: {
                        id: 'tenant-1'
                    },
                    organization: {
                        id: 'organization-1'
                    },
                    createdBy: {
                        id: 'user-1'
                    },
                    updatedAt: '2026-05-16T11:09:13.047Z',
                    optional: null
                }
            }
        } as MessageEvent

        const normalized = normalizeRunStreamMessage(message)

        expect(normalized.data.data).toEqual({
            id: 'message-1',
            conversationId: 'conversation-1',
            executionId: 'execution-1',
            role: 'ai',
            status: 'error',
            error: 'tool failed'
        })
        expect(normalized.data.data).not.toHaveProperty('content')
        expect(normalized.data.data).not.toHaveProperty('parent')
        expect(normalized.data.data).not.toHaveProperty('tenant')
        expect(normalized.data.data).not.toHaveProperty('organization')
        expect(normalized.data.data).not.toHaveProperty('createdBy')
        expect(normalized.data.data).not.toHaveProperty('updatedAt')
        expect(JSON.stringify(normalized.data)).not.toContain('optional')
    })

    it('leaves uncontrolled event payloads unchanged except existing nil cleanup', () => {
        const message = {
            data: {
                type: ChatMessageTypeEnum.EVENT,
                event: ChatMessageEventTypeEnum.ON_AGENT_START,
                data: {
                    id: 'execution-1',
                    messages: ['kept'],
                    subExecutions: [{ id: 'kept-sub' }],
                    optional: null
                }
            }
        } as MessageEvent

        const normalized = normalizeRunStreamMessage(message)

        expect(normalized.data.data).toEqual({
            id: 'execution-1',
            messages: ['kept'],
            subExecutions: [{ id: 'kept-sub' }]
        })
    })
})

describe('validateRunCreateInput', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('accepts send payloads', () => {
        const result = validateRunCreateInput(
            {
                action: 'send',
                message: {
                    input: { input: 'Hi' }
                },
                state: {
                    human: {
                        input: 'Hi'
                    }
                }
            },
            conversation
        )

        expect(result).toMatchObject({
            action: 'send',
            message: {
                input: { input: 'Hi' }
            },
            state: {
                human: {
                    input: 'Hi'
                }
            }
        })
    })

    it('accepts resume payloads', () => {
        const result = validateRunCreateInput(
            {
                action: 'resume',
                conversationId: 'conversation-1',
                target: {
                    aiMessageId: 'message-1',
                    executionId: 'execution-1'
                },
                decision: {
                    type: 'confirm'
                }
            },
            conversation
        )

        expect(result).toEqual({
            action: 'resume',
            conversationId: 'conversation-1',
            target: {
                aiMessageId: 'message-1',
                executionId: 'execution-1'
            },
            decision: {
                type: 'confirm'
            }
        })
    })

    it('accepts legacy send payloads and normalizes them to v2', () => {
        const result = validateRunCreateInput(
            {
                id: 'client-message-1',
                conversationId: 'conversation-1',
                projectId: 'project-1',
                environmentId: 'environment-1',
                sandboxEnvironmentId: 'sandbox-1',
                input: { input: 'Tell me a joke.' },
                state: {
                    human: {
                        input: 'Tell me a joke.'
                    }
                }
            },
            conversation
        )

        expect(result).toEqual({
            action: 'send',
            conversationId: 'conversation-1',
            projectId: 'project-1',
            environmentId: 'environment-1',
            sandboxEnvironmentId: 'sandbox-1',
            message: {
                clientMessageId: 'client-message-1',
                input: { input: 'Tell me a joke.' }
            },
            state: {
                human: {
                    input: 'Tell me a joke.'
                }
            }
        })
    })

    it('normalizes legacy reference-only payloads to v2 without hydrating message input', () => {
        const referenceText = [
            'gramming Language :: Python :: 3.12",',
            '    "Programming Language :: Python",',
            '    "Topic :: Software Development",',
            ']',
            'requires-python = ">=3.10,<3.13"',
            'dynamic = ["dependencies", "optional-dependencies", "version"]',
            ' ',
            '[project.urls]'
        ].join('\n')

        const result = validateRunCreateInput(
            {
                conversationId: 'conversation-1',
                input: {
                    input: '',
                    references: [
                        {
                            label: 'pyproject.toml 14-21',
                            path: 'pyproject.toml',
                            startLine: 14,
                            endLine: 21,
                            text: referenceText,
                            taskId: 'task-1'
                        }
                    ]
                },
                state: {
                    human: {
                        input: '',
                        references: [
                            {
                                label: 'pyproject.toml 14-21',
                                path: 'pyproject.toml',
                                startLine: 14,
                                endLine: 21,
                                text: referenceText,
                                taskId: 'task-1'
                            }
                        ]
                    }
                }
            },
            conversation
        )

        expect(result).toEqual({
            action: 'send',
            conversationId: 'conversation-1',
            message: {
                input: {
                    input: '',
                    references: [
                        {
                            label: 'pyproject.toml 14-21',
                            path: 'pyproject.toml',
                            startLine: 14,
                            endLine: 21,
                            text: referenceText,
                            taskId: 'task-1'
                        }
                    ]
                }
            },
            state: {
                human: {
                    input: '',
                    references: [
                        {
                            label: 'pyproject.toml 14-21',
                            path: 'pyproject.toml',
                            startLine: 14,
                            endLine: 21,
                            text: referenceText,
                            taskId: 'task-1'
                        }
                    ]
                }
            }
        })
    })

    it('accepts legacy resume payloads and normalizes them to v2', () => {
        const result = validateRunCreateInput(
            {
                conversationId: 'conversation-1',
                id: 'message-1',
                executionId: 'execution-1',
                confirm: true,
                command: {
                    resume: {
                        approved: true
                    },
                    toolCalls: [{ id: 'call-1', args: { name: 'updated' } }],
                    update: {
                        status: 'patched'
                    },
                    agentKey: 'agent-1'
                },
                state: {
                    human: {
                        input: 'Continue'
                    }
                }
            },
            conversation
        )

        expect(result).toEqual({
            action: 'resume',
            conversationId: 'conversation-1',
            target: {
                aiMessageId: 'message-1',
                executionId: 'execution-1'
            },
            decision: {
                type: 'confirm',
                payload: {
                    approved: true
                }
            },
            patch: {
                agentKey: 'agent-1',
                toolCalls: [{ id: 'call-1', args: { name: 'updated' } }],
                update: {
                    status: 'patched'
                }
            },
            state: {
                human: {
                    input: 'Continue'
                }
            }
        })
    })

    it('accepts legacy retry payloads and normalizes them to v2', () => {
        const result = validateRunCreateInput(
            {
                conversationId: 'conversation-1',
                id: 'message-1',
                executionId: 'execution-1',
                retry: true,
                environmentId: 'environment-1',
                sandboxEnvironmentId: 'sandbox-1',
                input: { input: 'Retry this' }
            },
            conversation
        )

        expect(result).toEqual({
            action: 'retry',
            conversationId: 'conversation-1',
            source: {
                aiMessageId: 'message-1',
                executionId: 'execution-1'
            },
            environmentId: 'environment-1',
            sandboxEnvironmentId: 'sandbox-1'
        })
    })

    it('rejects missing input', () => {
        expect(() => validateRunCreateInput({}, conversation)).toThrow()
    })

    it('rejects a payload that names a different conversation than the thread', () => {
        expect(() =>
            validateRunCreateInput(
                {
                    action: 'send',
                    conversationId: 'conversation-2',
                    message: { input: { input: 'Hi' } }
                },
                conversation
            )
        ).toThrow(BadRequestException)
    })
})

describe('RunCreateStreamHandler environment resolution', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('merges run context env into the resolved environment', async () => {
        const environmentService = {
            findOneForRuntime: jest.fn().mockResolvedValue({
                id: 'environment-1',
                name: 'Default Environment',
                workspaceId: 'workspace-from-environment',
                variables: [
                    {
                        name: 'region',
                        value: 'us',
                        type: 'default'
                    }
                ]
            })
        }
        const handler = new RunCreateStreamHandler({} as any, {} as any, environmentService as any, {} as any)

        const result = await handler['resolveRequestEnvironment'](
            { environmentId: 'environment-1' },
            {
                action: 'send',
                conversationId: 'conversation-1',
                environmentId: 'environment-1',
                message: {
                    input: {
                        input: 'Create an assistant'
                    }
                }
            } as any,
            {
                env: {
                    workspaceId: 'workspace-from-request'
                }
            } as any
        )

        expect(environmentService.findOneForRuntime).toHaveBeenCalledWith('environment-1')
        expect(result).toEqual(
            expect.objectContaining({
                workspaceId: 'workspace-from-environment',
                variables: expect.arrayContaining([
                    expect.objectContaining({
                        name: 'workspaceId',
                        value: 'workspace-from-request'
                    })
                ])
            })
        )
    })
})

describe('assistant request principal', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(null)
    })

    it('ensures the target xpert principal user before returning the assistant runtime context', async () => {
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue(null)
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'xpert-1',
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                workspaceId: 'workspace-1',
                userId: null,
                user: null
            })
        }
        const xpertPrincipalService = {
            ensurePrincipalUser: jest.fn().mockResolvedValue({
                id: 'assistant-user-1',
                tenantId: 'tenant-1'
            })
        }
        await expect(
            resolveAssistantForRequest('xpert-1', publishedXpertAccessService, xpertPrincipalService)
        ).resolves.toMatchObject({
            id: 'xpert-1',
            userId: 'assistant-user-1',
            user: {
                id: 'assistant-user-1'
            }
        })

        expect(xpertPrincipalService.ensurePrincipalUser).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'xpert-1'
            })
        )
    })

    it('runs a delegated user session as the current user without creating an assistant principal', async () => {
        const currentUser = {
            id: 'user-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1'
        }
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue({
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
        })
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            ...currentUser,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            requestedUserId: 'user-1'
        })
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(currentUser)
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'xpert-1',
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                workspaceId: 'workspace-1',
                userId: null,
                user: null
            })
        }
        const xpertPrincipalService = {
            ensurePrincipalUser: jest.fn()
        }
        await expect(
            resolveAssistantForRequest('xpert-1', publishedXpertAccessService, xpertPrincipalService)
        ).resolves.toMatchObject({
            id: 'xpert-1',
            userId: 'user-1',
            user: currentUser
        })

        expect(xpertPrincipalService.ensurePrincipalUser).not.toHaveBeenCalled()
    })
})

describe('RunCreateStreamHandler execute', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue(null)
        ;(RequestContext.isOrganizationScope as jest.Mock).mockReturnValue(false)
    })

    it('forwards the full context, environment and enterprise attribution to Xpert chat', async () => {
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue({
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
        })
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            id: 'employee-1',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'xpert-1' },
            apiKey: {
                id: 'secret-1',
                token: '',
                resourceScope: { kind: 'assistant', xpertId: 'xpert-1' }
            },
            enterpriseH5Scope: {
                platform: 'dingtalk',
                integrationId: 'integration-1'
            }
        })
        ;(RequestContext.currentUserId as jest.Mock).mockReturnValue('employee-1')
        const commandBus = {
            execute: jest.fn(async (command) => {
                if (command instanceof XpertAgentExecutionUpsertCommand) {
                    return {
                        id: 'execution-1'
                    }
                }

                if (command instanceof XpertChatCommand) {
                    return of({
                        data: {
                            data: null
                        }
                    } as any)
                }

                return null
            })
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        createdById: 'employee-1',
                        xpertId: 'xpert-1',
                        options: {}
                    }
                }

                return {
                    id: 'xpert-1'
                }
            })
        }
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'xpert-1',
                environmentId: null
            }),
            getPublishedXpertInTenant: jest.fn()
        }

        const control = { start: jest.fn() }
        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            publishedXpertAccessService as any,
            undefined,
            undefined,
            undefined,
            control as never
        )

        await handler.execute({
            threadId: 'thread-1',
            runCreate: {
                assistant_id: 'xpert-1',
                input: {
                    action: 'send',
                    message: {
                        input: {
                            input: 'Create assistant'
                        }
                    }
                },
                context: {
                    scope: 'workspace',
                    target: {
                        type: 'assistant'
                    },
                    env: {
                        workspaceId: 'workspace-1',
                        region: 'cn'
                    }
                }
            }
        } as any)

        expect(control.start).toHaveBeenCalledWith('thread-1', 'execution-1', {
            scope: 'workspace',
            target: { type: 'assistant' },
            env: { workspaceId: 'workspace-1', region: 'cn' }
        })

        const xpertChatCommand = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof XpertChatCommand
        )?.[0]

        expect(publishedXpertAccessService.getAccessiblePublishedXpert).toHaveBeenCalledWith('xpert-1', {
            relations: ['user', 'createdBy', 'workspace']
        })
        expect(queryBus.execute).toHaveBeenCalledWith(expect.any(AssertChatConversationAccessQuery))
        expect(publishedXpertAccessService.getPublishedXpertInTenant).not.toHaveBeenCalled()
        expect(xpertChatCommand).toBeInstanceOf(XpertChatCommand)
        expect(xpertChatCommand.options).toMatchObject({
            from: 'dingtalk',
            fromEndUserId: 'employee-1',
            sourceIntegrationId: 'integration-1',
            integrationId: 'integration-1',
            channelType: 'enterprise_h5',
            context: {
                scope: 'workspace',
                target: {
                    type: 'assistant'
                },
                env: {
                    workspaceId: 'workspace-1',
                    region: 'cn'
                }
            },
            environment: {
                name: 'Request Environment',
                variables: expect.arrayContaining([
                    expect.objectContaining({
                        name: 'workspaceId',
                        value: 'workspace-1'
                    }),
                    expect.objectContaining({
                        name: 'region',
                        value: 'cn'
                    })
                ])
            },
            streamPersistence: {
                transport: 'redis-stream',
                threadId: 'thread-1',
                runId: 'execution-1'
            }
        })
    })

    it('atomically backfills the assistant on a legacy unbound conversation', async () => {
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue(null)
        const commandBus = {
            execute: jest.fn(async (command) => {
                if (command instanceof ChatConversationBindXpertCommand) {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: 'xpert-1',
                        options: {}
                    }
                }

                if (command instanceof XpertAgentExecutionUpsertCommand) {
                    return {
                        id: 'execution-1'
                    }
                }

                if (command instanceof XpertChatCommand) {
                    return EMPTY
                }

                return null
            })
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: null,
                        options: {}
                    }
                }

                return null
            })
        }
        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            {
                getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                    id: 'xpert-1',
                    environmentId: null
                })
            } as any
        )

        await handler.execute({
            threadId: 'thread-1',
            runCreate: {
                assistant_id: 'xpert-1',
                input: {
                    action: 'send',
                    message: {
                        input: {
                            input: 'Continue the legacy thread'
                        }
                    }
                }
            }
        } as any)

        const bindCommand = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof ChatConversationBindXpertCommand
        )?.[0] as ChatConversationBindXpertCommand

        expect(bindCommand).toMatchObject({
            conversationId: 'conversation-1',
            xpertId: 'xpert-1'
        })
        expect(
            commandBus.execute.mock.calls.some(([command]) => command instanceof ChatConversationUpsertCommand)
        ).toBe(false)
    })

    it('forwards raw message input to Xpert chat and leaves hydration to downstream handlers', async () => {
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue(null)
        const commandBus = {
            execute: jest.fn(async (command) => {
                if (command instanceof XpertAgentExecutionUpsertCommand) {
                    return {
                        id: 'execution-1'
                    }
                }

                if (command instanceof XpertChatCommand) {
                    return of({
                        data: {
                            data: null
                        }
                    } as any)
                }

                return null
            })
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: 'xpert-1',
                        options: {},
                        status: 'idle'
                    }
                }

                return {
                    id: 'xpert-1'
                }
            })
        }
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'xpert-1',
                environmentId: null
            }),
            getPublishedXpertInTenant: jest.fn()
        }

        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            publishedXpertAccessService as any
        )

        await handler.execute({
            threadId: 'thread-1',
            runCreate: {
                assistant_id: 'xpert-1',
                input: {
                    action: 'send',
                    message: {
                        input: {
                            input: 'Summarize this',
                            referenceComposition: 'compose',
                            references: [
                                {
                                    type: 'quote',
                                    source: 'Pasted text',
                                    text: 'Long pasted content'
                                }
                            ]
                        }
                    },
                    state: {
                        human: {
                            input: 'Summarize this',
                            referenceComposition: 'compose',
                            references: [
                                {
                                    type: 'quote',
                                    source: 'Pasted text',
                                    text: 'Long pasted content'
                                }
                            ]
                        }
                    }
                }
            }
        } as any)

        const xpertChatCommand = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof XpertChatCommand
        )?.[0] as XpertChatCommand

        expect(xpertChatCommand.request).toMatchObject({
            action: 'send',
            message: {
                input: {
                    input: 'Summarize this',
                    referenceComposition: 'compose',
                    references: [
                        {
                            type: 'quote',
                            source: 'Pasted text',
                            text: 'Long pasted content'
                        }
                    ]
                }
            }
        })
    })

    it('keeps the authenticated API key account when resolving tenant Assistants', async () => {
        const request = {
            headers: {
                'organization-id': 'org-created-by-owner'
            },
            user: {
                id: 'assistant-user-1',
                tenantId: 'tenant-1',
                apiKeyUserId: 'assistant-user-1',
                requestedOrganizationId: null,
                ownerUserId: 'owner-user-1',
                principalType: 'api_key'
            }
        }
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue({
            id: 'key-1',
            tenantId: 'tenant-1',
            userId: 'assistant-user-1',
            resourceScope: { kind: 'assistant', xpertId: 'xpert-tenant-1' },
            createdById: 'owner-user-1'
        })
        const authenticated = request.user
        const apiKey = RequestContext.currentApiKey()
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            ...authenticated,
            apiKey,
            resourceScope: apiKey.resourceScope
        })
        ;(RequestContext.currentRequest as jest.Mock).mockReturnValue(request)
        ;(RequestContext.currentUser as jest.Mock).mockImplementation(() => request.user)

        const commandBus = {
            execute: jest.fn(async (command) => {
                if (command instanceof XpertAgentExecutionUpsertCommand) {
                    return {
                        id: 'execution-1'
                    }
                }

                if (command instanceof XpertChatCommand) {
                    return of({
                        data: {
                            data: null
                        }
                    } as any)
                }

                return null
            })
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: 'xpert-tenant-1',
                        options: {}
                    }
                }

                return null
            })
        }
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'xpert-tenant-1',
                tenantId: 'tenant-1',
                organizationId: null,
                workspaceId: 'workspace-1',
                user: {
                    id: 'assistant-user-1',
                    tenantId: 'tenant-1',
                    username: 'assistant-user'
                }
            }),
            getPublishedXpertInTenant: jest.fn()
        }

        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            publishedXpertAccessService as any
        )

        await handler.execute({
            threadId: 'thread-1',
            runCreate: {
                assistant_id: 'xpert-tenant-1',
                input: {
                    action: 'send',
                    message: {
                        input: {
                            input: 'Create assistant'
                        }
                    }
                }
            }
        } as any)

        expect(publishedXpertAccessService.getAccessiblePublishedXpert).toHaveBeenCalledWith('xpert-tenant-1', {
            relations: ['user', 'createdBy', 'workspace']
        })
        expect(request.headers['organization-id']).toBeUndefined()
        expect(request.headers['x-scope-level']).toBe('tenant')
        expect(request.user).toBe(authenticated)
        expect(request.user).toMatchObject({
            id: 'assistant-user-1',
            tenantId: 'tenant-1',
            principalType: 'api_key',
            ownerUserId: 'owner-user-1',
            apiKeyUserId: 'assistant-user-1',
            requestedOrganizationId: null
        })
    })

    it('keeps an explicit api key request user when resolving assistant runs', async () => {
        const request = {
            headers: {
                'organization-id': 'org-created-by-owner'
            },
            user: {
                id: 'end-user-1',
                tenantId: 'tenant-1',
                apiKeyUserId: 'assistant-user-1',
                requestedOrganizationId: null,
                ownerUserId: 'owner-user-1',
                requestedUserId: 'end-user-1',
                principalType: 'api_key'
            }
        }
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue({
            id: 'key-1',
            tenantId: 'tenant-1',
            userId: 'assistant-user-1',
            resourceScope: { kind: 'assistant', xpertId: 'xpert-tenant-1' },
            createdById: 'owner-user-1'
        })
        const authenticated = request.user
        const apiKey = RequestContext.currentApiKey()
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            ...authenticated,
            apiKey,
            resourceScope: apiKey.resourceScope
        })
        ;(RequestContext.currentRequest as jest.Mock).mockReturnValue(request)
        ;(RequestContext.currentUser as jest.Mock).mockImplementation(() => request.user)

        const commandBus = {
            execute: jest.fn(async (command) => {
                if (command instanceof XpertAgentExecutionUpsertCommand) {
                    return {
                        id: 'execution-1'
                    }
                }

                if (command instanceof XpertChatCommand) {
                    return of({
                        data: {
                            data: null
                        }
                    } as any)
                }

                return null
            })
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: 'xpert-tenant-1',
                        options: {}
                    }
                }

                return null
            })
        }
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'xpert-tenant-1',
                tenantId: 'tenant-1',
                organizationId: null,
                user: {
                    id: 'assistant-user-1',
                    tenantId: 'tenant-1',
                    username: 'assistant-user'
                }
            }),
            getPublishedXpertInTenant: jest.fn()
        }

        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            publishedXpertAccessService as any
        )

        await handler.execute({
            threadId: 'thread-1',
            runCreate: {
                assistant_id: 'xpert-tenant-1',
                input: {
                    action: 'send',
                    message: {
                        input: {
                            input: 'Create assistant'
                        }
                    }
                }
            }
        } as any)

        expect(request.headers['organization-id']).toBeUndefined()
        expect(request.headers['x-scope-level']).toBe('tenant')
        expect(request.user).toBe(authenticated)
        expect(request.user).toMatchObject({
            id: 'end-user-1',
            tenantId: 'tenant-1',
            requestedUserId: 'end-user-1',
            principalType: 'api_key',
            ownerUserId: 'owner-user-1'
        })
    })

    it('allows workspace-bound api keys for assistants in the same workspace', async () => {
        const request = {
            headers: {
                'organization-id': 'org-created-by-owner'
            },
            user: {
                id: 'owner-user-1',
                tenantId: 'tenant-1',
                ownerUserId: 'owner-user-1',
                principalType: 'api_key'
            }
        }
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue({
            id: 'key-1',
            tenantId: 'tenant-1',
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' },
            userId: 'owner-user-1',
            createdById: 'owner-user-1'
        })
        ;(RequestContext.currentRequest as jest.Mock).mockReturnValue(request)
        ;(RequestContext.currentUser as jest.Mock).mockImplementation(() => request.user)

        const commandBus = {
            execute: jest.fn(async (command) => {
                if (command instanceof XpertAgentExecutionUpsertCommand) {
                    return {
                        id: 'execution-1'
                    }
                }

                if (command instanceof XpertChatCommand) {
                    return of({
                        data: {
                            data: null
                        }
                    } as any)
                }

                return null
            })
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: 'xpert-workspace-1',
                        options: {}
                    }
                }

                return null
            })
        }
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'xpert-workspace-1',
                tenantId: 'tenant-1',
                organizationId: null,
                workspaceId: 'workspace-1',
                user: {
                    id: 'assistant-user-1',
                    tenantId: 'tenant-1',
                    username: 'assistant-user'
                }
            }),
            getPublishedXpertInTenant: jest.fn()
        }

        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            publishedXpertAccessService as any
        )

        await handler.execute({
            threadId: 'thread-1',
            runCreate: {
                assistant_id: 'xpert-workspace-1',
                input: {
                    action: 'send',
                    message: {
                        input: {
                            input: 'Create assistant'
                        }
                    }
                }
            }
        } as any)

        expect(publishedXpertAccessService.getAccessiblePublishedXpert).toHaveBeenCalledWith('xpert-workspace-1', {
            relations: ['user', 'createdBy', 'workspace']
        })
        expect(request.headers['organization-id']).toBeUndefined()
        expect(request.headers['x-scope-level']).toBe('tenant')
    })

    it('rejects workspace-bound api keys for assistants in a different workspace', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            principalType: 'api_key',
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' }
        })
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue({
            id: 'key-1',
            tenantId: 'tenant-1',
            resourceScope: { kind: 'workspace', workspaceId: 'workspace-1' },
            userId: 'owner-user-1',
            createdById: 'owner-user-1'
        })
        ;(RequestContext.currentRequest as jest.Mock).mockReturnValue({
            headers: {
                'organization-id': 'org-created-by-owner'
            }
        })
        ;(RequestContext.currentUser as jest.Mock).mockReturnValue(null)

        const commandBus = {
            execute: jest.fn()
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: 'xpert-workspace-2',
                        options: {}
                    }
                }

                return null
            })
        }
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'xpert-workspace-2',
                tenantId: 'tenant-1',
                organizationId: null,
                workspaceId: 'workspace-2'
            }),
            getPublishedXpertInTenant: jest.fn()
        }

        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            publishedXpertAccessService as any
        )

        await expect(
            handler.execute({
                threadId: 'thread-1',
                runCreate: {
                    assistant_id: 'xpert-workspace-2',
                    input: {
                        action: 'send',
                        message: {
                            input: {
                                input: 'Create assistant'
                            }
                        }
                    }
                }
            } as any)
        ).rejects.toThrow('API key is not allowed to access this workspace assistant.')

        expect(commandBus.execute).not.toHaveBeenCalled()
        expect(publishedXpertAccessService.getAccessiblePublishedXpert).toHaveBeenCalledWith('xpert-workspace-2', {
            relations: ['user', 'createdBy', 'workspace']
        })
    })

    it('uses published access checks for system-bound assistant ids in external run APIs', async () => {
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue(null)
        const commandBus = {
            execute: jest.fn(async (command) => {
                if (command instanceof XpertAgentExecutionUpsertCommand) {
                    return { id: 'execution-1' }
                }

                if (command instanceof XpertChatCommand) {
                    return of({
                        data: {
                            data: null
                        }
                    } as any)
                }

                return null
            })
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: 'org-assistant-1',
                        options: {}
                    }
                }

                return null
            })
        }
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'org-assistant-1',
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                environmentId: null
            }),
            getPublishedXpertInTenant: jest.fn()
        }

        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            publishedXpertAccessService as any
        )

        await handler.execute({
            threadId: 'thread-1',
            runCreate: {
                assistant_id: 'org-assistant-1',
                input: {
                    action: 'send',
                    message: {
                        input: {
                            input: 'Create assistant'
                        }
                    }
                }
            }
        } as any)

        expect(publishedXpertAccessService.getAccessiblePublishedXpert).toHaveBeenCalledWith('org-assistant-1', {
            relations: ['user', 'createdBy', 'workspace']
        })
        expect(publishedXpertAccessService.getPublishedXpertInTenant).not.toHaveBeenCalled()
    })

    it('returns a direct stream when background follow_up is submitted', async () => {
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue(null)
        const commandBus = {
            execute: jest.fn(async (command) => {
                if (command instanceof XpertChatCommand) {
                    return EMPTY
                }

                return null
            })
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: 'xpert-1',
                        status: 'busy',
                        options: {}
                    }
                }

                if (query instanceof AssertXpertAgentExecutionAccessQuery) {
                    return {
                        id: 'execution-1',
                        threadId: 'thread-1'
                    }
                }

                return {
                    id: 'xpert-1'
                }
            })
        }
        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            {
                getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                    id: 'xpert-1',
                    environmentId: null
                }),
                getPublishedXpertInTenant: jest.fn()
            } as any
        )

        const { stream, streamTransport } = await handler.execute({
            threadId: 'thread-1',
            runCreate: {
                assistant_id: 'xpert-1',
                input: {
                    action: 'follow_up',
                    conversationId: 'conversation-1',
                    mode: 'steer',
                    target: {
                        executionId: 'execution-1'
                    },
                    message: {
                        clientMessageId: 'client-message-1',
                        input: {
                            input: 'Please change direction'
                        }
                    }
                }
            }
        } as any)

        expect(streamTransport).toBe('direct')
        await new Promise<void>((resolve, reject) => {
            stream.subscribe({
                complete: () => resolve(),
                error: reject
            })
        })
    })

    it('rejects a supplied resume execution from another thread before it can be upserted', async () => {
        ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue(null)
        const commandBus = {
            execute: jest.fn()
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query.constructor.name === 'GetChatConversationQuery') {
                    return {
                        id: 'conversation-1',
                        threadId: 'thread-1',
                        xpertId: 'xpert-1',
                        options: {}
                    }
                }
                if (query instanceof AssertXpertAgentExecutionAccessQuery) {
                    throw new ForbiddenException('Access denied')
                }
                return null
            })
        }
        const handler = new RunCreateStreamHandler(
            commandBus as any,
            queryBus as any,
            {
                findOneForRuntime: jest.fn().mockResolvedValue(undefined)
            } as any,
            {
                getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                    id: 'xpert-1',
                    environmentId: null
                })
            } as any
        )

        await expect(
            handler.execute({
                threadId: 'thread-1',
                runCreate: {
                    assistant_id: 'xpert-1',
                    input: {
                        action: 'resume',
                        conversationId: 'conversation-1',
                        target: {
                            aiMessageId: 'message-1',
                            executionId: 'victim-execution'
                        },
                        decision: {
                            type: 'confirm'
                        }
                    }
                }
            } as any)
        ).rejects.toBeInstanceOf(ForbiddenException)

        expect(queryBus.execute).toHaveBeenCalledWith(
            new AssertXpertAgentExecutionAccessQuery('victim-execution', 'contribute', 'thread-1')
        )
        expect(commandBus.execute).not.toHaveBeenCalled()
    })
    it.each([undefined, { targetXpertId: 'target-xpert', env: { workspaceId: 'original-workspace', region: 'cn' } }])(
        'restores a paused branch with saved context %j without replaying input',
        async (savedContext) => {
            ;(RequestContext.currentApiKey as jest.Mock).mockReturnValue(null)
            const conversation = { id: 'conversation', threadId: 'primary', xpertId: 'xpert-1', options: {} }
            const checkpoint = { threadId: 'branch', checkpointNs: '', checkpointId: 'saved' }
            const control = {
                getResumeContext: jest.fn().mockResolvedValue(savedContext),
                claimResume: jest.fn().mockResolvedValue(checkpoint),
                bindResumedExecution: jest.fn(),
                start: jest.fn(),
                releaseResume: jest.fn()
            }
            const threads = {
                requireByThreadId: jest.fn().mockResolvedValue({ threadId: 'branch', status: 'paused', conversation }),
                claimForRun: jest.fn()
            }
            const commands = {
                execute: jest.fn(async (command) => {
                    if (command instanceof XpertAgentExecutionUpsertCommand)
                        return { id: 'new-run', threadId: 'branch' }
                    if (command instanceof XpertChatCommand) return EMPTY
                    throw new Error(`Unexpected command ${command.constructor.name}`)
                })
            }
            const queries = {
                execute: jest.fn(async (query) => {
                    if (query instanceof AssertXpertAgentExecutionAccessQuery)
                        return { id: 'old-run', threadId: 'branch', agentKey: 'agent', type: 'agent' }
                    if (query.constructor.name === 'GetXpertWorkflowQuery')
                        return { graph: { nodes: [], connections: [] } }
                    return null
                })
            }
            const handler = new RunCreateStreamHandler(
                commands as never,
                queries as never,
                { findOneForRuntime: jest.fn().mockResolvedValue(undefined) } as never,
                { getAccessiblePublishedXpert: jest.fn().mockResolvedValue({ id: 'xpert-1' }) } as never,
                undefined,
                undefined,
                threads as never,
                control as never
            )
            const result = await handler.execute({
                threadId: 'branch',
                resumePaused: { executionId: 'old-run', pauseId: 'token' },
                runCreate: {
                    assistant_id: 'xpert-1',
                    input: { action: 'resume', target: { executionId: 'old-run' }, decision: { type: 'confirm' } }
                }
            } as never)
            expect(control.claimResume).toHaveBeenCalledWith(
                'branch',
                'old-run',
                'token',
                'graph-v1',
                legacyThreadGraphRevision({ nodes: [], connections: [] }),
                expect.any(String)
            )
            expect(control.bindResumedExecution).toHaveBeenCalledWith('branch', 'token', 'new-run', expect.any(String))
            expect(threads.claimForRun).not.toHaveBeenCalled()
            expect(result.execution.id).toBe('new-run')
            const upsert = commands.execute.mock.calls.find(
                ([command]) => command instanceof XpertAgentExecutionUpsertCommand
            )?.[0]
            expect(upsert.execution.id).toBeUndefined()
            expect(upsert.execution.metadata).toMatchObject({ resumedFromExecutionId: 'old-run' })
            expect(upsert.execution.type).toBe('agent')
            const chat = commands.execute.mock.calls.find(([command]) => command instanceof XpertChatCommand)?.[0]
            expect(chat.options).toMatchObject({
                threadId: 'branch',
                isDerivedThread: true,
                execution: { id: 'new-run' },
                resumeCheckpoint: checkpoint,
                streamPersistence: { runId: 'new-run' }
            })
            expect(control.getResumeContext).toHaveBeenCalledWith('branch', 'old-run', 'token')
            expect(chat.options.context).toEqual(savedContext)
            if (savedContext) {
                expect(chat.options.environment.variables).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({ name: 'workspaceId', value: 'original-workspace' }),
                        expect.objectContaining({ name: 'region', value: 'cn' })
                    ])
                )
            }
            expect(queries.execute).toHaveBeenCalledWith(
                new AssertXpertAgentExecutionAccessQuery('old-run', 'contribute', 'branch')
            )
        }
    )
})
