import { RequestContext } from '@xpert-ai/plugin-sdk'

// Existing orchestration scenarios use an authoring principal; restricted projection has separate coverage.
beforeEach(() => jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true))
afterEach(() => jest.restoreAllMocks())

import { IApiPrincipal, UserType, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'

jest.mock('../assistant-binding/assistant-binding.service', () => ({
    AssistantBindingService: class {}
}))
jest.mock('../xpert', () => ({
    PublishedXpertAccessService: class {},
    AssistantModelSelectionService: class {}
}))
jest.mock('../skill-package/skill-package.service', () => ({
    SkillPackageService: class {}
}))
jest.mock('../prompt-workflow/prompt-workflow.service', () => ({
    PromptWorkflowService: class {}
}))

import { GetRuntimeCapabilitiesCommand } from '../xpert/runtime-capabilities/get-runtime-capabilities.command'
import { GetRuntimeCapabilitiesHandler } from '../xpert/runtime-capabilities/get-runtime-capabilities.handler'

import { AssistantsController } from './assistant.controller'
import { RuntimeCapabilitiesService } from '../xpert/runtime-capabilities/runtime-capabilities.service'
import { RuntimeCommandService } from '../xpert/runtime-capabilities/runtime-command.service'

function createController(
    publishedXpertAccessService: unknown,
    assistantBindingService: unknown,
    agentMiddlewareRegistry: unknown,
    skillPackageService: unknown,
    runtimeCommandService: RuntimeCommandService,
    promptWorkflowService: unknown
) {
    const runtimeCapabilitiesService = new RuntimeCapabilitiesService(
        agentMiddlewareRegistry as ConstructorParameters<typeof RuntimeCapabilitiesService>[0],
        skillPackageService as ConstructorParameters<typeof RuntimeCapabilitiesService>[1],
        runtimeCommandService,
        promptWorkflowService as ConstructorParameters<typeof RuntimeCapabilitiesService>[3],
        assistantBindingService as ConstructorParameters<typeof RuntimeCapabilitiesService>[4],
        { assertAllowed: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[5],
        { listSkills: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[6],
        { resolveAssistant: jest.fn().mockResolvedValue(null) } as never
    )

    const handler = new GetRuntimeCapabilitiesHandler(runtimeCapabilitiesService)
    return new AssistantsController(
        publishedXpertAccessService as unknown as ConstructorParameters<typeof AssistantsController>[0],
        {
            execute: (command: GetRuntimeCapabilitiesCommand) => handler.execute(command)
        } as unknown as ConstructorParameters<typeof AssistantsController>[1],
        {
            getModels: jest.fn(),
            setPreference: jest.fn()
        } as unknown as ConstructorParameters<typeof AssistantsController>[2],
        { execute: jest.fn() } as never,
        { evaluateMany: jest.fn().mockResolvedValue({}) },
        { isEnabled: jest.fn().mockResolvedValue(false) }
    )
}

describe('AssistantsController', () => {
    it('exposes resolved primary model capacity to both ChatKit metadata locations', async () => {
        const primary = { copilotId: 'provider', model: 'primary', modelType: 'llm' }
        const assistant = {
            id: 'assistant',
            tenantId: 'tenant',
            agent: { key: 'agent', copilotModel: primary },
            createdAt: new Date(),
            updatedAt: new Date()
        }
        const access = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue(assistant),
            findAccessiblePublishedXperts: jest.fn().mockResolvedValue([assistant])
        }
        const queryBus = { execute: jest.fn().mockResolvedValue(1000000) }
        const controller = new AssistantsController(
            access as never,
            {} as never,
            {} as never,
            queryBus as never,
            { evaluateMany: jest.fn() },
            { isEnabled: jest.fn().mockResolvedValue(false) }
        )
        expect(await controller.getOne('assistant')).toMatchObject({
            metadata: { context_size: 1000000 },
            config: { configurable: { context_size: 1000000 } }
        })
        expect(await controller.search({ limit: 10, offset: 0 })).toEqual([
            expect.objectContaining({
                metadata: expect.objectContaining({ context_size: 1000000 })
            })
        ])
        expect(queryBus.execute).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', model: primary }))
        expect(primary).not.toHaveProperty('options')
    })
    it('keeps technical credentials on published presentation even with authoring role permissions', async () => {
        const apiKey = { token: 'fixture', tenantId: 'tenant', userId: 'technical', resourceScope: null }
        const principal: IApiPrincipal = {
            id: 'technical',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            principalType: 'api_key',
            apiKeyUserId: 'technical',
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            apiKey
        }
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
        const access = {
            getAccessiblePublishedXpert: jest.fn().mockResolvedValue({
                id: 'assistant',
                graph: { nodes: [], connections: [] },
                options: { secret: 'configuration' },
                createdAt: new Date(),
                updatedAt: new Date()
            })
        }
        const commands = { execute: jest.fn() }
        const controller = new AssistantsController(
            access as never,
            commands as never,
            {} as never,
            { execute: jest.fn() } as never,
            { evaluateMany: jest.fn().mockResolvedValue({}) },
            { isEnabled: jest.fn().mockResolvedValue(false) }
        )
        await expect(controller.getRuntimeCapabilities('assistant', true)).rejects.toMatchObject({ status: 403 })
        expect(commands.execute).not.toHaveBeenCalled()
        expect(JSON.stringify(await controller.getOne('assistant'))).not.toContain('configuration')
    })
    it('rejects draft capabilities without authoring visibility while retaining published access', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        const access = {
            getAccessiblePublishedXpert: jest
                .fn()
                .mockResolvedValue({ id: 'assistant', graph: { nodes: [], connections: [] } })
        }
        const commands = { execute: jest.fn().mockResolvedValue({ skills: [], plugins: [] }) }
        const controller = new AssistantsController(
            access as never,
            commands as never,
            {} as never,
            { execute: jest.fn() } as never,
            { evaluateMany: jest.fn().mockResolvedValue({}) },
            { isEnabled: jest.fn().mockResolvedValue(false) }
        )
        await expect(controller.getRuntimeCapabilities('assistant', true)).rejects.toMatchObject({ status: 403 })
        expect(commands.execute).not.toHaveBeenCalled()
        await expect(controller.getRuntimeCapabilities('assistant', false)).resolves.toEqual({
            allowedActions: [],
            skills: [],
            plugins: []
        })
        expect(commands.execute).toHaveBeenCalledTimes(1)
    })

    it('forwards Project scope when loading runtime capabilities', async () => {
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn(async () => ({
                id: 'assistant-1',
                workspaceId: 'workspace-1',
                graph: { nodes: [], connections: [] }
            }))
        }
        const commandBus = { execute: jest.fn(async () => ({ skills: [], plugins: [] })) }
        const controller = new AssistantsController(
            publishedXpertAccessService as unknown as ConstructorParameters<typeof AssistantsController>[0],
            commandBus as unknown as ConstructorParameters<typeof AssistantsController>[1],
            { getModels: jest.fn(), setPreference: jest.fn() } as unknown as ConstructorParameters<
                typeof AssistantsController
            >[2],
            { execute: jest.fn() } as never,
            { evaluateMany: jest.fn().mockResolvedValue({}) },
            { isEnabled: jest.fn().mockResolvedValue(false) }
        )

        await controller.getRuntimeCapabilities('assistant-1', undefined, 'project-1')

        expect(commandBus.execute).toHaveBeenCalledWith(
            new GetRuntimeCapabilitiesCommand(
                expect.objectContaining({ id: 'assistant-1' }),
                'assistant-1',
                'project-1'
            )
        )
    })

    it('hides required middleware nodes from runtime plugin capabilities', async () => {
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn(async () => ({
                id: 'assistant-1',
                workspaceId: 'workspace-1',
                agent: {
                    key: 'agent-1'
                },
                graph: {
                    nodes: [
                        {
                            key: 'skills-middleware',
                            type: 'workflow',
                            entity: {
                                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                                provider: 'skillsMiddleware',
                                options: {
                                    skills: ['skill-default'],
                                    repositoryDefault: {
                                        repositoryId: 'repo-default',
                                        disabledSkillIds: ['skill-repo-disabled']
                                    }
                                }
                            }
                        },
                        {
                            key: 'required-middleware',
                            type: 'workflow',
                            entity: {
                                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                                provider: 'provider-a',
                                required: true
                            }
                        },
                        {
                            key: 'optional-middleware',
                            type: 'workflow',
                            entity: {
                                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                                provider: 'provider-b',
                                tools: {
                                    visible: true,
                                    hidden: false
                                }
                            }
                        },
                        {
                            key: 'required-sub-agent',
                            type: 'agent',
                            entity: {
                                key: 'required-sub-agent',
                                name: 'required-sub-agent',
                                title: 'Required Sub Agent',
                                description: 'Always available'
                            }
                        },
                        {
                            key: 'optional-sub-agent',
                            type: 'agent',
                            entity: {
                                key: 'optional-sub-agent',
                                name: 'optional-sub-agent',
                                title: 'Optional Sub Agent',
                                description: 'Enabled on demand',
                                avatar: {
                                    emoji: {
                                        id: 'sparkles',
                                        unified: '2728'
                                    }
                                },
                                parameters: [
                                    {
                                        name: 'topic',
                                        type: 'text'
                                    }
                                ]
                            }
                        },
                        {
                            key: 'sub-agent-toolset',
                            type: 'toolset',
                            entity: {
                                id: 'sub-agent-toolset',
                                name: 'Search Tools',
                                tools: [
                                    {
                                        name: 'search',
                                        enabled: true
                                    },
                                    {
                                        name: 'disabled_search',
                                        enabled: false
                                    }
                                ]
                            }
                        },
                        {
                            key: 'optional-xpert',
                            type: 'xpert',
                            entity: {
                                id: 'optional-xpert',
                                slug: 'optional-collaborator',
                                name: 'Optional Collaborator',
                                title: 'Optional Collaborator',
                                description: 'External collaborator',
                                avatar: {
                                    url: 'https://example.com/avatar.png'
                                },
                                agent: {
                                    key: 'collaborator-agent',
                                    parameters: [
                                        {
                                            name: 'brief',
                                            type: 'text'
                                        }
                                    ]
                                },
                                toolsets: [
                                    {
                                        id: 'collaborator-toolset',
                                        name: 'Collaborator Tools',
                                        tools: [
                                            {
                                                name: 'delegate',
                                                enabled: true
                                            }
                                        ]
                                    }
                                ],
                                knowledgebases: [
                                    {
                                        id: 'collaborator-kb',
                                        name: 'Collaborator Knowledge'
                                    }
                                ]
                            }
                        }
                    ],
                    connections: [
                        { type: 'workflow', from: 'agent-1', to: 'skills-middleware' },
                        { type: 'workflow', from: 'agent-1', to: 'required-middleware' },
                        { type: 'workflow', from: 'agent-1', to: 'optional-middleware' },
                        {
                            key: 'agent-1/required-sub-agent',
                            type: 'agent',
                            from: 'agent-1',
                            to: 'required-sub-agent',
                            required: true
                        },
                        {
                            key: 'agent-1/optional-sub-agent',
                            type: 'agent',
                            from: 'agent-1',
                            to: 'optional-sub-agent',
                            required: false
                        },
                        {
                            key: 'optional-sub-agent/sub-agent-toolset',
                            type: 'toolset',
                            from: 'optional-sub-agent',
                            to: 'sub-agent-toolset'
                        },
                        {
                            key: 'agent-1/optional-xpert',
                            type: 'xpert',
                            from: 'agent-1',
                            to: 'optional-xpert',
                            required: false
                        }
                    ]
                }
            }))
        }
        const assistantBindingService = {
            getUserPreferenceByAssistantId: jest.fn(async () => null)
        }
        const agentMiddlewareRegistry = {
            get: jest.fn((provider: string) => ({
                meta: {
                    label: {
                        en_US: provider === 'provider-b' ? 'Provider B' : 'Provider A'
                    },
                    description: {
                        en_US: `${provider} description`
                    },
                    icon: {
                        type: 'svg',
                        value: `<svg viewBox="0 0 16 16"><path d="M2 2h12v12H2z" /></svg>`,
                        color: '#00d2e6'
                    }
                }
            }))
        }
        const skillPackageService = {
            getAllByWorkspaceForRuntime: jest.fn(async () => ({
                items: [
                    {
                        id: 'skill-default',
                        workspaceId: 'workspace-1',
                        name: 'Default Skill',
                        metadata: {
                            icon: {
                                type: 'svg',
                                value: `<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /></svg>`,
                                alt: 'Default Skill'
                            },
                            color: '#2563EB',
                            commands: [
                                {
                                    name: 'review',
                                    label: 'Review',
                                    description: 'Review the selected context',
                                    action: {
                                        type: 'submit_prompt',
                                        template: 'Review this: {{args}}'
                                    }
                                },
                                {
                                    name: 'Invalid Name',
                                    action: {
                                        type: 'submit_prompt',
                                        template: 'Ignore me'
                                    }
                                },
                                {
                                    name: 'empty',
                                    action: {
                                        type: 'submit_prompt',
                                        template: ''
                                    }
                                }
                            ]
                        },
                        skillIndex: {
                            name: 'Default Skill',
                            description: 'Loaded by default',
                            repositoryId: 'repo-explicit',
                            repository: {
                                id: 'repo-explicit',
                                name: 'Explicit repo',
                                provider: 'github'
                            }
                        }
                    },
                    {
                        id: 'skill-repo-default',
                        workspaceId: 'workspace-1',
                        name: 'Repository Default Skill',
                        skillIndex: {
                            name: 'Repository Default Skill',
                            description: 'Loaded by repository default',
                            repositoryId: 'repo-default',
                            repository: {
                                id: 'repo-default',
                                name: 'Default repo',
                                provider: 'github'
                            }
                        }
                    },
                    {
                        id: 'skill-repo-disabled',
                        workspaceId: 'workspace-1',
                        name: 'Disabled Repository Skill',
                        skillIndex: {
                            name: 'Disabled Repository Skill',
                            repositoryId: 'repo-default',
                            repository: {
                                id: 'repo-default',
                                name: 'Default repo',
                                provider: 'github'
                            }
                        }
                    }
                ]
            }))
        }
        const promptWorkflowService = {
            resolveRuntimeCommandProfile: jest.fn(async () => ({
                hasProfile: false,
                xpertCommands: [],
                workspaceCommands: [],
                preferredSkillEntries: [],
                skillEntries: []
            }))
        }

        const controller = createController(
            publishedXpertAccessService,
            assistantBindingService,
            agentMiddlewareRegistry,
            skillPackageService,
            new RuntimeCommandService(),
            promptWorkflowService
        )

        await expect(controller.getRuntimeCapabilities('assistant-1')).resolves.toEqual({
            allowedActions: [],
            skills: [
                {
                    id: 'runtime-skill/v1/xpert/assistant-1/skill-default',
                    workspaceId: 'workspace-1',
                    label: 'Default Skill',
                    description: 'Loaded by default',
                    repositoryName: 'Explicit repo',
                    provider: 'github',
                    meta: {
                        icon: {
                            type: 'svg',
                            value: `<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /></svg>`,
                            alt: 'Default Skill'
                        },
                        color: '#2563EB',
                        skillSource: {
                            type: 'xpert',
                            ownerId: 'assistant-1',
                            label: 'assistant-1',
                            skillId: 'skill-default'
                        }
                    },
                    default: true
                },
                {
                    id: 'runtime-skill/v1/xpert/assistant-1/skill-repo-default',
                    meta: {
                        skillSource: {
                            type: 'xpert',
                            ownerId: 'assistant-1',
                            label: 'assistant-1',
                            skillId: 'skill-repo-default'
                        }
                    },
                    workspaceId: 'workspace-1',
                    label: 'Repository Default Skill',
                    description: 'Loaded by repository default',
                    repositoryName: 'Default repo',
                    provider: 'github',
                    default: true
                },
                {
                    id: 'runtime-skill/v1/xpert/assistant-1/skill-repo-disabled',
                    meta: {
                        skillSource: {
                            type: 'xpert',
                            ownerId: 'assistant-1',
                            label: 'assistant-1',
                            skillId: 'skill-repo-disabled'
                        }
                    },
                    workspaceId: 'workspace-1',
                    label: 'Disabled Repository Skill',
                    description: undefined,
                    repositoryName: 'Default repo',
                    provider: 'github'
                }
            ],
            plugins: [
                {
                    nodeKey: 'optional-middleware',
                    provider: 'provider-b',
                    label: 'Provider B',
                    description: 'provider-b description',
                    meta: {
                        icon: {
                            type: 'svg',
                            value: `<svg viewBox="0 0 16 16"><path d="M2 2h12v12H2z" /></svg>`,
                            color: '#00d2e6'
                        }
                    },
                    toolNames: ['visible']
                }
            ],
            subAgents: [
                {
                    nodeKey: 'optional-sub-agent',
                    type: 'agent',
                    label: 'Optional Sub Agent',
                    name: 'optional-sub-agent',
                    description: 'Enabled on demand',
                    avatar: {
                        emoji: {
                            id: 'sparkles',
                            unified: '2728'
                        }
                    },
                    agentKey: 'optional-sub-agent',
                    parameters: [
                        {
                            name: 'topic',
                            type: 'text'
                        }
                    ],
                    toolNames: ['search'],
                    toolsetNames: ['Search Tools'],
                    knowledgebaseNames: []
                },
                {
                    nodeKey: 'optional-xpert',
                    type: 'xpert',
                    label: 'Optional Collaborator',
                    name: 'optional-collaborator',
                    description: 'External collaborator',
                    avatar: {
                        url: 'https://example.com/avatar.png'
                    },
                    agentKey: 'collaborator-agent',
                    xpertId: 'optional-xpert',
                    parameters: [
                        {
                            name: 'brief',
                            type: 'text'
                        }
                    ],
                    toolNames: ['delegate'],
                    toolsetNames: ['Collaborator Tools'],
                    knowledgebaseNames: ['Collaborator Knowledge']
                }
            ],
            commands: [
                {
                    name: 'review',
                    label: 'Review',
                    description: 'Review the selected context',
                    icon: {
                        type: 'svg',
                        value: `<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /></svg>`,
                        alt: 'Default Skill'
                    },
                    category: 'prompt_workflow',
                    argsHint: '<args>',
                    kind: 'prompt_workflow',
                    workflow: {
                        type: 'prompt_workflow',
                        name: 'review',
                        label: 'Review',
                        description: 'Review the selected context'
                    },
                    meta: {
                        icon: {
                            type: 'svg',
                            value: `<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /></svg>`,
                            alt: 'Default Skill'
                        }
                    },
                    action: {
                        type: 'submit_prompt',
                        template: 'Review this: {{args}}',
                        runtimeCapabilities: {
                            mode: 'allowlist',
                            skills: {
                                workspaceId: 'workspace-1',
                                ids: ['runtime-skill/v1/xpert/assistant-1/skill-default']
                            },
                            plugins: {
                                nodeKeys: []
                            },
                            subAgents: {
                                nodeKeys: []
                            }
                        }
                    },
                    source: {
                        type: 'skill',
                        skillId: 'runtime-skill/v1/xpert/assistant-1/skill-default',
                        workspaceId: 'workspace-1',
                        label: 'Default Skill'
                    }
                }
            ]
        })
        expect(agentMiddlewareRegistry.get).toHaveBeenCalledTimes(2)
        expect(agentMiddlewareRegistry.get).toHaveBeenCalledWith('provider-a')
        expect(agentMiddlewareRegistry.get).toHaveBeenCalledWith('provider-b')
    })

    it('loads runtime capabilities from the xpert draft when requested', async () => {
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn(async () => ({
                id: 'assistant-1',
                workspaceId: 'workspace-1',
                name: 'Published Assistant',
                title: 'Published Assistant',
                agent: {
                    key: 'published-agent'
                },
                graph: {
                    nodes: [],
                    connections: []
                },
                draft: {
                    team: {
                        name: 'Draft Assistant',
                        title: 'Draft Assistant',
                        agent: {
                            key: 'draft-agent'
                        }
                    },
                    nodes: [
                        {
                            key: 'draft-skills-middleware',
                            type: 'workflow',
                            entity: {
                                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                                provider: 'skillsMiddleware',
                                options: {
                                    skills: ['draft-skill']
                                }
                            }
                        },
                        {
                            key: 'draft-sub-agent-a',
                            type: 'agent',
                            entity: {
                                key: 'draft-sub-agent-a',
                                name: 'draft-sub-agent-a',
                                title: 'Draft Sub Agent A',
                                description: 'Handles draft sub-agent A.'
                            }
                        },
                        {
                            key: 'draft-sub-agent-b',
                            type: 'agent',
                            entity: {
                                key: 'draft-sub-agent-b',
                                name: 'draft-sub-agent-b',
                                title: 'Draft Sub Agent B',
                                description: 'Handles draft sub-agent B.'
                            }
                        }
                    ],
                    connections: [
                        { type: 'workflow', from: 'draft-agent', to: 'draft-skills-middleware' },
                        { type: 'agent', from: 'draft-agent', to: 'draft-sub-agent-a' },
                        { type: 'agent', from: 'draft-agent', to: 'draft-sub-agent-b' }
                    ]
                }
            }))
        }
        const assistantBindingService = {
            getUserPreferenceByAssistantId: jest.fn(async () => null)
        }
        const skillPackageService = {
            getAllByWorkspaceForRuntime: jest.fn(async () => ({
                items: [
                    {
                        id: 'draft-skill',
                        workspaceId: 'workspace-1',
                        name: 'Draft Skill',
                        skillIndex: {
                            name: 'Draft Skill'
                        }
                    }
                ]
            }))
        }
        const promptWorkflowService = {
            resolveRuntimeCommandProfile: jest.fn(async () => ({
                hasProfile: false,
                xpertCommands: [],
                workspaceCommands: [],
                preferredSkillEntries: [],
                skillEntries: []
            }))
        }
        const controller = createController(
            publishedXpertAccessService,
            assistantBindingService,
            {
                get: jest.fn()
            },
            skillPackageService,
            new RuntimeCommandService(),
            promptWorkflowService
        )

        const result = await controller.getRuntimeCapabilities('assistant-1', 'true')

        expect(result.skills).toEqual([
            {
                id: 'runtime-skill/v1/xpert/assistant-1/draft-skill',
                meta: {
                    skillSource: {
                        type: 'xpert',
                        ownerId: 'assistant-1',
                        label: 'Draft Assistant',
                        skillId: 'draft-skill'
                    }
                },
                workspaceId: 'workspace-1',
                label: 'Draft Skill',
                description: undefined,
                repositoryName: undefined,
                provider: undefined,
                default: true
            }
        ])
        expect(result.subAgents).toEqual([
            {
                nodeKey: 'draft-sub-agent-a',
                type: 'agent',
                label: 'Draft Sub Agent A',
                name: 'draft-sub-agent-a',
                description: 'Handles draft sub-agent A.',
                agentKey: 'draft-sub-agent-a',
                toolNames: [],
                toolsetNames: [],
                knowledgebaseNames: []
            },
            {
                nodeKey: 'draft-sub-agent-b',
                type: 'agent',
                label: 'Draft Sub Agent B',
                name: 'draft-sub-agent-b',
                description: 'Handles draft sub-agent B.',
                agentKey: 'draft-sub-agent-b',
                toolNames: [],
                toolsetNames: [],
                knowledgebaseNames: []
            }
        ])
        expect(skillPackageService.getAllByWorkspaceForRuntime).toHaveBeenCalled()
        expect(skillPackageService.getAllByWorkspaceForRuntime.mock.calls[0].slice(0, 3)).toEqual([
            'workspace-1',
            expect.objectContaining({
                relations: ['skillIndex', 'skillIndex.repository']
            }),
            false
        ])
        expect(promptWorkflowService.resolveRuntimeCommandProfile).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'assistant-1',
                title: 'Draft Assistant',
                agent: expect.objectContaining({
                    key: 'draft-agent'
                })
            })
        )
    })

    it('filters user-disabled skills from runtime capabilities', async () => {
        const runtimeCapabilities = {
            mode: 'allowlist',
            skills: {
                workspaceId: 'workspace-1',
                ids: ['skill-enabled', 'skill-disabled']
            },
            plugins: {
                nodeKeys: []
            },
            subAgents: {
                nodeKeys: []
            }
        }
        const publishedXpertAccessService = {
            getAccessiblePublishedXpert: jest.fn(async () => ({
                id: 'assistant-1',
                workspaceId: 'workspace-1',
                title: 'Assistant 1',
                agent: {
                    key: 'agent-1'
                },
                graph: {
                    nodes: [
                        {
                            key: 'skills-middleware',
                            type: 'workflow',
                            entity: {
                                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                                provider: 'skillsMiddleware',
                                options: {
                                    skills: ['skill-enabled', 'skill-disabled']
                                }
                            }
                        }
                    ],
                    connections: [{ type: 'workflow', from: 'agent-1', to: 'skills-middleware' }]
                }
            }))
        }
        const assistantBindingService = {
            getUserPreferenceByAssistantId: jest.fn(async () => ({
                toolPreferences: {
                    version: 1,
                    skills: {
                        'workspace-1': {
                            workspaceId: 'workspace-1',
                            disabledSkillIds: ['skill-disabled']
                        }
                    }
                }
            }))
        }
        const skillPackageService = {
            getAllByWorkspaceForRuntime: jest.fn(async () => ({
                items: [
                    {
                        id: 'skill-enabled',
                        workspaceId: 'workspace-1',
                        name: 'Enabled Skill',
                        metadata: {
                            commands: [
                                {
                                    name: 'enabled-command',
                                    action: {
                                        type: 'submit_prompt',
                                        template: 'Use enabled skill'
                                    }
                                }
                            ]
                        },
                        skillIndex: {
                            name: 'Enabled Skill'
                        }
                    },
                    {
                        id: 'skill-disabled',
                        workspaceId: 'workspace-1',
                        name: 'Disabled Skill',
                        metadata: {
                            commands: [
                                {
                                    name: 'disabled-command',
                                    action: {
                                        type: 'submit_prompt',
                                        template: 'Use disabled skill'
                                    }
                                }
                            ]
                        },
                        skillIndex: {
                            name: 'Disabled Skill'
                        }
                    }
                ]
            }))
        }
        const promptWorkflowService = {
            resolveRuntimeCommandProfile: jest.fn(async () => ({
                hasProfile: false,
                xpertCommands: [
                    {
                        name: 'workflow-command',
                        template: 'Workflow command',
                        runtimeCapabilities
                    }
                ],
                workspaceCommands: [],
                preferredSkillEntries: [],
                skillEntries: []
            }))
        }
        const controller = createController(
            publishedXpertAccessService,
            assistantBindingService,
            {
                get: jest.fn()
            },
            skillPackageService,
            new RuntimeCommandService(),
            promptWorkflowService
        )

        const result = await controller.getRuntimeCapabilities('assistant-1')

        expect(result.skills).toEqual([
            {
                id: 'runtime-skill/v1/xpert/assistant-1/skill-enabled',
                meta: {
                    skillSource: {
                        type: 'xpert',
                        ownerId: 'assistant-1',
                        label: 'Assistant 1',
                        skillId: 'skill-enabled'
                    }
                },
                workspaceId: 'workspace-1',
                label: 'Enabled Skill',
                description: undefined,
                repositoryName: undefined,
                provider: undefined,
                default: true
            }
        ])
        expect(result.commands).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'workflow-command',
                    action: expect.objectContaining({
                        runtimeCapabilities: expect.objectContaining({
                            skills: {
                                workspaceId: 'workspace-1',
                                ids: ['runtime-skill/v1/xpert/assistant-1/skill-enabled']
                            }
                        })
                    })
                }),
                expect.objectContaining({
                    name: 'enabled-command'
                })
            ])
        )
        expect(result.commands).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'disabled-command'
                })
            ])
        )
    })
})
