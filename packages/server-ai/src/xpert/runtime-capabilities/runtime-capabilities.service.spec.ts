import { createRuntimeSkillCapabilityId, LanguagesEnum, WorkflowNodeTypeEnum, XpertTypeEnum } from '@xpert-ai/contracts'

import { RequestContext } from '@xpert-ai/plugin-sdk'

jest.mock('../../assistant-binding/assistant-binding.service', () => ({
    AssistantBindingService: class {}
}))
jest.mock('../../skill-package/skill-package.service', () => ({
    SkillPackageService: class {}
}))
jest.mock('../../prompt-workflow/prompt-workflow.service', () => ({
    PromptWorkflowService: class {}
}))

import { RuntimeCapabilitiesService } from './runtime-capabilities.service'
import { RuntimeCommandService } from './runtime-command.service'
import { XpertProjectContentService } from '../../xpert-project/services/project-content.service'

describe('RuntimeCapabilitiesService', () => {
    afterEach(() => jest.restoreAllMocks())

    it.each([
        [LanguagesEnum.SimplifiedChinese, '文档编制', '编写项目文档。'],
        [LanguagesEnum.English, 'Document writing', 'Write project documents.']
    ] as const)(
        'localizes skill presentation for %s and omits plugin-relative icons',
        async (language, label, description) => {
            jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(language)
            const service = new RuntimeCapabilitiesService(
                { get: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[0],
                {
                    getAllByWorkspaceForRuntime: jest.fn(async () => ({
                        items: [
                            {
                                id: 'documents-skill',
                                workspaceId: 'workspace-1',
                                name: 'documents',
                                metadata: {
                                    displayName: { en_US: 'Document writing', zh_Hans: '文档编制' },
                                    description: { en_US: 'Write project documents.', zh_Hans: '编写项目文档。' },
                                    icon: {
                                        type: 'image',
                                        value: './assets/icon.png'
                                    },
                                    color: '#2563EB'
                                },
                                skillIndex: {
                                    name: 'documents'
                                }
                            }
                        ]
                    }))
                } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[1],
                new RuntimeCommandService(),
                {
                    resolveRuntimeCommandProfile: jest.fn(async () => ({
                        hasProfile: false,
                        xpertCommands: [],
                        workspaceCommands: [],
                        preferredSkillEntries: [],
                        skillEntries: []
                    }))
                } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[3],
                {
                    getUserPreferenceByAssistantId: jest.fn(async () => null)
                } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[4],
                { assertAllowed: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[5],
                { listSkills: jest.fn() } as unknown as XpertProjectContentService,
                { resolveAssistant: jest.fn().mockResolvedValue(null) } as never
            )

            const result = await service.getRuntimeCapabilities({
                id: 'bosi',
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
                                provider: 'skillsMiddleware'
                            }
                        }
                    ],
                    connections: [{ type: 'workflow', from: 'agent-1', to: 'skills-middleware' }]
                }
            } as unknown as Parameters<RuntimeCapabilitiesService['getRuntimeCapabilities']>[0])

            expect(result.skills).toEqual([
                {
                    id: createRuntimeSkillCapabilityId({
                        type: 'xpert',
                        ownerId: 'bosi',
                        skillId: 'documents-skill'
                    }),
                    workspaceId: 'workspace-1',
                    label,
                    description,
                    repositoryName: undefined,
                    provider: undefined,
                    meta: {
                        color: '#2563EB',
                        skillSource: {
                            type: 'xpert',
                            ownerId: 'bosi',
                            label: 'bosi',
                            skillId: 'documents-skill'
                        }
                    }
                }
            ])
        }
    )

    it('does not page workspace skills when building runtime capabilities', async () => {
        const skillPackages = Array.from({ length: 12 }, (_, index) => {
            const id = `skill-${index + 1}`
            return {
                id,
                workspaceId: 'workspace-1',
                name: id,
                skillIndex: {
                    name: id
                }
            }
        })
        const getAllByWorkspaceForRuntime = jest.fn(async (_workspaceId: string, query: { take?: number }) => ({
            items: skillPackages.slice(0, typeof query.take === 'number' ? query.take : skillPackages.length)
        }))
        const service = new RuntimeCapabilitiesService(
            { get: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[0],
            { getAllByWorkspaceForRuntime } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[1],
            new RuntimeCommandService(),
            {
                resolveRuntimeCommandProfile: jest.fn(async () => ({
                    hasProfile: false,
                    xpertCommands: [],
                    workspaceCommands: [],
                    preferredSkillEntries: [],
                    skillEntries: []
                }))
            } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[3],
            {
                getUserPreferenceByAssistantId: jest.fn(async () => null)
            } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[4],
            { assertAllowed: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[5],
            { listSkills: jest.fn() } as unknown as XpertProjectContentService,
            { resolveAssistant: jest.fn().mockResolvedValue(null) } as never
        )

        const result = await service.getRuntimeCapabilities({
            id: 'bosi',
            slug: 'bosi',
            name: 'Bosi',
            type: XpertTypeEnum.Agent,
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
                            provider: 'skillsMiddleware'
                        }
                    }
                ],
                connections: [{ type: 'workflow', from: 'agent-1', to: 'skills-middleware' }]
            }
        } as unknown as Parameters<RuntimeCapabilitiesService['getRuntimeCapabilities']>[0])

        expect(result.skills.map((skill) => skill.id)).toEqual(
            skillPackages.map((skill) =>
                createRuntimeSkillCapabilityId({ type: 'xpert', ownerId: 'bosi', skillId: skill.id })
            )
        )
        const query = getAllByWorkspaceForRuntime.mock.calls[0]?.[1]
        expect(query).not.toHaveProperty('take')
        expect(query).not.toHaveProperty('skip')
    })

    it('counts accessible Workspace skills even when the primary Agent does not mount Skills Middleware', async () => {
        const getAllByWorkspaceForRuntime = jest.fn(async () => ({
            items: [
                { id: 'skill-a', workspaceId: 'workspace-1' },
                { id: 'skill-b', workspaceId: 'workspace-1' },
                { id: 'skill-c', workspaceId: 'workspace-1' }
            ]
        }))
        const getUserPreferenceByAssistantId = jest.fn(async () => ({
            toolPreferences: {
                version: 1,
                skills: {
                    'workspace-1': {
                        workspaceId: 'workspace-1',
                        disabledSkillIds: ['skill-b']
                    }
                }
            }
        }))
        const service = new RuntimeCapabilitiesService(
            { get: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[0],
            { getAllByWorkspaceForRuntime } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[1],
            new RuntimeCommandService(),
            {
                resolveRuntimeCommandProfile: jest.fn()
            } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[3],
            { getUserPreferenceByAssistantId } as unknown as ConstructorParameters<
                typeof RuntimeCapabilitiesService
            >[4],
            { assertAllowed: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[5],
            { listSkills: jest.fn() } as unknown as XpertProjectContentService,
            { resolveAssistant: jest.fn().mockResolvedValue(null) } as never
        )

        await expect(
            service.countAccessibleWorkspaceSkills(
                {
                    id: 'assistant-1',
                    workspaceId: 'workspace-1',
                    graph: { nodes: [], connections: [] }
                } as unknown as Parameters<RuntimeCapabilitiesService['countAccessibleWorkspaceSkills']>[0],
                'assistant-1'
            )
        ).resolves.toBe(2)

        expect(getUserPreferenceByAssistantId).toHaveBeenCalledWith('assistant-1')
        expect(getAllByWorkspaceForRuntime).toHaveBeenCalledWith(
            'workspace-1',
            expect.objectContaining({
                relations: ['skillIndex', 'skillIndex.repository'],
                withDeleted: false
            }),
            false,
            null
        )
    })

    it.each([undefined, 'project-1'])(
        'resolves installed plugin skills for a command in scope %s',
        async (projectId) => {
            const binding = 'plugin:bid:skill:writing'
            const disabled = 'plugin:bid:skill:disabled'
            const ids = [binding, 'installed', disabled, 'disabled', 'missing', 'plugin:bid:skill:missing', binding]
            const selection = { skills: { ids }, plugins: { nodeKeys: [] }, subAgents: { nodeKeys: [] } }
            const service = new RuntimeCapabilitiesService(
                { get: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[0],
                {
                    getAllByWorkspaceForRuntime: async () => ({
                        items: [
                            { id: 'installed', name: 'writing', sharedSkillId: binding },
                            { id: 'disabled', sharedSkillId: disabled }
                        ]
                    })
                } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[1],
                new RuntimeCommandService(),
                {
                    resolveRuntimeCommandProfile: async () => ({
                        hasProfile: true,
                        preferredSkillEntries: [],
                        skillEntries: [],
                        workspaceCommands: [],
                        xpertCommands: [
                            {
                                name: 'prepare',
                                sourceType: 'xpert',
                                template: 'Prepare {{args}}',
                                actionType: 'insert_invocation',
                                runtimeCapabilities: { mode: 'allowlist', ...selection, recommended: selection }
                            }
                        ]
                    })
                } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[3],
                {
                    getUserPreferenceByAssistantId: async () => ({
                        toolPreferences: {
                            version: 1,
                            skills: { workspace: { workspaceId: 'workspace', disabledSkillIds: ['disabled'] } }
                        }
                    })
                } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[4],
                {
                    assertAllowed: async () => ({ project: { id: projectId, name: 'Project' } })
                } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[5],
                {
                    listSkills: async () => ({ items: [{ id: 'writing', name: 'writing', enabled: true }] })
                } as unknown as XpertProjectContentService,
                { resolveAssistant: jest.fn().mockResolvedValue(null) } as never
            )
            const result = await service.getRuntimeCapabilities(
                {
                    id: 'assistant',
                    workspaceId: 'workspace',
                    agent: { key: 'main' },
                    graph: {
                        nodes: [
                            {
                                key: 'skills',
                                type: 'workflow',
                                entity: { type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: 'skillsMiddleware' }
                            }
                        ],
                        connections: [{ type: 'workflow', from: 'main', to: 'skills' }]
                    }
                } as unknown as Parameters<RuntimeCapabilitiesService['getRuntimeCapabilities']>[0],
                'assistant',
                projectId
            )
            const runtimeId = createRuntimeSkillCapabilityId({
                type: 'xpert',
                ownerId: 'assistant',
                skillId: 'installed'
            })
            const skills = { workspaceId: 'workspace', ids: [runtimeId] }
            expect(result.commands.find((command) => command.name === 'prepare')?.action).toMatchObject({
                type: 'insert_invocation',
                runtimeCapabilities: { skills, recommended: { skills } }
            })
        }
    )

    it('keeps all enabled Xpert skills and adds enabled Project skills using distinct source identities', async () => {
        const getAllByWorkspaceForRuntime = jest.fn(async () => ({
            items: [
                {
                    id: 'docx-editor',
                    workspaceId: 'workspace-1',
                    name: 'docx-editor',
                    skillIndex: { name: 'docx-editor' }
                },
                {
                    id: 'workspace-private',
                    workspaceId: 'workspace-1',
                    name: 'workspace-private',
                    skillIndex: { name: 'workspace-private' }
                }
            ]
        }))
        const assertAllowed = jest.fn(async () => ({
            project: { id: 'project-1', name: 'Workbench 1' },
            role: 'member'
        }))
        const listSkills = jest.fn(async () => ({
            items: [
                {
                    id: 'pdf',
                    name: 'pdf',
                    description: 'Read PDF files',
                    path: 'skills/pdf/SKILL.md',
                    enabled: true,
                    source: 'repository'
                },
                {
                    id: 'disabled',
                    name: 'disabled',
                    path: 'skills/disabled/SKILL.md',
                    enabled: false,
                    source: 'upload'
                }
            ],
            total: 2
        }))
        const service = new RuntimeCapabilitiesService(
            { get: jest.fn() } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[0],
            { getAllByWorkspaceForRuntime } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[1],
            new RuntimeCommandService(),
            {
                resolveRuntimeCommandProfile: jest.fn(async () => ({
                    hasProfile: false,
                    xpertCommands: [],
                    workspaceCommands: [],
                    preferredSkillEntries: [],
                    skillEntries: []
                }))
            } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[3],
            {
                getUserPreferenceByAssistantId: jest.fn(async () => null)
            } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[4],
            { assertAllowed } as unknown as ConstructorParameters<typeof RuntimeCapabilitiesService>[5],
            { listSkills } as unknown as XpertProjectContentService,
            { resolveAssistant: jest.fn().mockResolvedValue(null) } as never
        )

        const result = await service.getRuntimeCapabilities(
            {
                id: 'xpert-1',
                name: 'DOCX assistant',
                workspaceId: 'workspace-1',
                agent: { key: 'agent-1' },
                graph: {
                    nodes: [
                        {
                            key: 'skills-middleware',
                            type: 'workflow',
                            entity: {
                                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                                provider: 'skillsMiddleware',
                                options: { skills: ['docx-editor'] }
                            }
                        }
                    ],
                    connections: [{ type: 'workflow', from: 'agent-1', to: 'skills-middleware' }]
                }
            } as unknown as Parameters<RuntimeCapabilitiesService['getRuntimeCapabilities']>[0],
            'xpert-1',
            'project-1'
        )

        expect(assertAllowed).toHaveBeenCalledWith('project-1', 'xpert-1')
        expect(listSkills).toHaveBeenCalledWith('project-1')
        expect(getAllByWorkspaceForRuntime.mock.calls[0].slice(0, 3)).toEqual([
            'workspace-1',
            expect.objectContaining({ relations: ['skillIndex', 'skillIndex.repository'] }),
            false
        ])
        expect(result.skills.map((skill) => skill.label)).toEqual(['docx-editor', 'workspace-private', 'pdf'])
        expect(result.skills).toEqual([
            expect.objectContaining({
                id: createRuntimeSkillCapabilityId({
                    type: 'xpert',
                    ownerId: 'xpert-1',
                    skillId: 'docx-editor'
                }),
                workspaceId: 'workspace-1',
                default: true,
                meta: expect.objectContaining({
                    skillSource: {
                        type: 'xpert',
                        ownerId: 'xpert-1',
                        label: 'DOCX assistant',
                        skillId: 'docx-editor'
                    }
                })
            }),
            expect.objectContaining({
                id: createRuntimeSkillCapabilityId({
                    type: 'xpert',
                    ownerId: 'xpert-1',
                    skillId: 'workspace-private'
                }),
                workspaceId: 'workspace-1',
                meta: expect.objectContaining({
                    skillSource: {
                        type: 'xpert',
                        ownerId: 'xpert-1',
                        label: 'DOCX assistant',
                        skillId: 'workspace-private'
                    }
                })
            }),
            {
                id: createRuntimeSkillCapabilityId({
                    type: 'project',
                    ownerId: 'project-1',
                    skillId: 'pdf'
                }),
                workspaceId: 'project:project-1',
                label: 'pdf',
                description: 'Read PDF files',
                provider: 'project',
                meta: {
                    skillSource: {
                        type: 'project',
                        ownerId: 'project-1',
                        label: 'Workbench 1',
                        skillId: 'pdf'
                    }
                },
                default: true
            }
        ])
    })
})
