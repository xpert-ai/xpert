jest.mock('./file-change-stats.service', () => ({ FileChangeStatsService: class {} }))
jest.mock('i18next', () => ({
    t: jest.fn((key: string) => `translated:${key}`)
}))

import { ChatTaskSummaryService } from './task-summary.service'
import type { ChatConversation } from './conversation.entity'

describe('ChatTaskSummaryService', () => {
    it('projects legacy messages without writes and returns three-item previews with totals', async () => {
        const legacyMessage = {
            id: 'legacy-1',
            conversationId: 'conversation-1',
            content: '<proposed_plan># Legacy plan\nRestore this summary.</proposed_plan>',
            createdAt: new Date('2026-07-13T00:00:00.000Z'),
            updatedAt: new Date('2026-07-13T00:00:00.000Z')
        }
        const messages = [
            legacyMessage,
            {
                id: 'message-2',
                taskSummary: {
                    version: 1 as const,
                    outputs: Array.from({ length: 4 }, (_, index) => ({
                        id: `output-${index + 1}`,
                        kind: 'document' as const,
                        title: `Output ${index + 1}`,
                        resource: { type: 'artifact' as const, artifactId: `artifact-${index + 1}` },
                        updatedAt: `2026-07-13T0${index + 1}:00:00.000Z`
                    })),
                    sources: [
                        {
                            id: 'sub-agent:Agent_researcher',
                            kind: 'sub_agent' as const,
                            title: 'Agent_researcher'
                        },
                        { id: 'attachment:file-1', kind: 'attachment' as const, title: 'brief.pdf' }
                    ]
                },
                followUpStatus: 'pending' as const,
                followUpMode: 'queue' as const,
                createdAt: new Date('2026-07-13T05:00:00.000Z'),
                updatedAt: new Date('2026-07-13T05:00:00.000Z')
            }
        ]
        const messageService = {
            findAllInOrganizationOrTenant: jest.fn(() =>
                Promise.resolve({
                    items: messages.map((message) => ({ ...message, conversationId: 'conversation-1' })),
                    total: messages.length
                })
            ),
            filterAuthorizedFileRelations: jest.fn((message, conversationId) => {
                if (message.conversationId !== conversationId) throw new Error('Conversation scope missing')
                return Promise.resolve({ ...message, attachments: [], fileAssets: [] })
            }),
            save: jest.fn((message) => Promise.resolve(message))
        }
        const goalService = {
            getByConversationId: jest.fn(() => Promise.resolve(null))
        }
        const executionService = {
            findAllInOrganizationOrTenant: jest.fn(() =>
                Promise.resolve({
                    items: [
                        {
                            id: 'root-agent',
                            category: 'agent',
                            agentKey: 'Agent_primary',
                            title: 'Primary agent',
                            status: 'running',
                            updatedAt: new Date('2026-07-13T05:00:00.000Z')
                        },
                        {
                            id: 'agent-1',
                            parentId: 'root-agent',
                            category: 'agent',
                            agentKey: 'Agent_researcher',
                            title: 'Researcher',
                            status: 'error',
                            updatedAt: new Date('2026-07-13T03:00:00.000Z')
                        },
                        {
                            id: 'agent-2',
                            parentId: 'root-agent',
                            category: 'agent',
                            agentKey: 'Agent_researcher',
                            title: 'Researcher',
                            status: 'success',
                            updatedAt: new Date('2026-07-13T04:00:00.000Z')
                        },
                        {
                            id: 'agent-3',
                            parentId: 'root-agent',
                            category: 'agent',
                            agentKey: 'Agent_writer',
                            title: 'Writer',
                            status: 'success',
                            updatedAt: new Date('2026-07-13T03:30:00.000Z')
                        },
                        {
                            id: 'workflow-1',
                            parentId: 'root-agent',
                            category: 'workflow',
                            agentKey: 'Agent_writer',
                            title: 'Workflow step',
                            status: 'running',
                            updatedAt: new Date('2026-07-13T05:30:00.000Z')
                        }
                    ],
                    total: 1
                })
            )
        }
        const service = new ChatTaskSummaryService(
            messageService as never,
            goalService as never,
            executionService as never,
            {
                find: jest.fn(() =>
                    Promise.resolve([
                        { key: 'Agent_researcher', name: 'researcher' },
                        { key: 'Agent_writer', name: 'writer' }
                    ])
                )
            } as never
        )

        const result = await service.getSnapshot(conversation())

        expect(messageService.findAllInOrganizationOrTenant).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ select: expect.not.arrayContaining(['content']) })
        )
        expect(messageService.save).not.toHaveBeenCalled()
        expect(messageService.filterAuthorizedFileRelations).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'legacy-1' }),
            'conversation-1'
        )
        expect(result.outputs.items).toHaveLength(3)
        expect(result.outputs.total).toBe(4)
        expect(result.sources).toMatchObject({
            items: [{ id: 'attachment:file-1', kind: 'attachment', title: 'brief.pdf' }],
            total: 1
        })
        expect(result.agents).toEqual({
            items: [
                expect.objectContaining({ id: 'agent-2', title: 'researcher', status: 'success' }),
                expect.objectContaining({ id: 'agent-3', title: 'writer', status: 'success' })
            ],
            total: 2
        })
        expect(result.agents.items).not.toContainEqual(expect.objectContaining({ id: 'root-agent' }))
        expect(result.agents.items).not.toContainEqual(expect.objectContaining({ id: 'workflow-1' }))
        expect(result.pending.items[0]).toMatchObject({
            id: 'follow-up:message-2',
            kind: 'follow_up',
            title: 'translated:server-ai:ChatTaskSummary.PendingFollowUpMessage'
        })
    })

    it('deduplicates newer contributions and caps section pages at 50', async () => {
        const outputs = Array.from({ length: 60 }, (_, index) => ({
            id: `output-${index}`,
            kind: 'document' as const,
            title: `Output ${index}`,
            resource: { type: 'artifact' as const, artifactId: `artifact-${index}` },
            updatedAt: `2026-07-13T01:${String(index).padStart(2, '0')}:00.000Z`
        }))
        outputs.push({
            id: 'output-1',
            kind: 'document',
            title: 'Newest output',
            resource: { type: 'artifact', artifactId: 'artifact-1' },
            updatedAt: '2026-07-13T03:00:00.000Z'
        })
        const messageService = {
            findAllInOrganizationOrTenant: jest.fn().mockResolvedValue({
                items: [{ id: 'message-1', taskSummary: { version: 1, outputs } }],
                total: 1
            }),
            filterAuthorizedFileRelations: jest.fn(async (message) => message),
            save: jest.fn()
        }
        const service = new ChatTaskSummaryService(
            messageService as never,
            { getByConversationId: jest.fn(() => Promise.resolve(null)) } as never,
            { findAllInOrganizationOrTenant: jest.fn(() => Promise.resolve({ items: [], total: 0 })) } as never,
            { find: jest.fn(() => Promise.resolve([])) } as never
        )

        await expect(service.listSection(conversation(), 'unknown')).rejects.toThrow(
            'translated:server-ai:Error.UnsupportedTaskSummarySection'
        )

        const page = await service.listSection(conversation(), 'outputs', 0, 500)

        expect(page.limit).toBe(50)
        expect(page.items).toHaveLength(50)
        expect(page.total).toBe(60)
        expect(page.items[0]).toMatchObject({ id: 'output-1', title: 'Newest output' })
    })

    it('re-extracts outputs and sources from messages with an incomplete persisted summary', async () => {
        const messageService = {
            findAllInOrganizationOrTenant: jest.fn().mockResolvedValue({
                items: [
                    {
                        id: 'message-1',
                        taskSummary: { version: 1 },
                        content: [
                            {
                                type: 'component',
                                data: {
                                    artifact: {
                                        files: [
                                            {
                                                fileName: 'generated-video.mp4',
                                                workspacePath: 'files/videos/generated-video.mp4',
                                                mimeType: 'video/mp4'
                                            }
                                        ]
                                    }
                                }
                            },
                            {
                                type: 'component',
                                data: {
                                    tool: 'web_search',
                                    status: 'success',
                                    output: [
                                        'Title: Research report',
                                        'URL: https://example.com/research-report',
                                        'Published: 2026-07-13'
                                    ].join('\n')
                                }
                            }
                        ],
                        createdAt: new Date('2026-07-13T05:00:00.000Z'),
                        updatedAt: new Date('2026-07-13T05:00:00.000Z')
                    }
                ],
                total: 1
            }),
            filterAuthorizedFileRelations: jest.fn(async (message) => message),
            save: jest.fn()
        }
        const service = new ChatTaskSummaryService(
            messageService as never,
            { getByConversationId: jest.fn(() => Promise.resolve(null)) } as never,
            { findAllInOrganizationOrTenant: jest.fn(() => Promise.resolve({ items: [], total: 0 })) } as never,
            { find: jest.fn(() => Promise.resolve([])) } as never
        )

        const result = await service.getSnapshot(conversation())

        expect(messageService.findAllInOrganizationOrTenant).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ select: expect.arrayContaining(['content', 'taskSummary']) })
        )
        expect(result.outputs).toEqual({
            items: [
                expect.objectContaining({
                    id: 'artifact:files/videos/generated-video.mp4',
                    title: 'generated-video.mp4'
                })
            ],
            total: 1
        })
        expect(result.sources).toMatchObject({
            items: [
                expect.objectContaining({
                    id: 'web:https://example.com/research-report',
                    title: 'Research report',
                    resource: { type: 'url', url: 'https://example.com/research-report' }
                })
            ],
            total: 1
        })
    })

    it('summarizes ChatKit questions and forms separately from native plan approval', async () => {
        const service = createEmptyService()
        const interrupted = conversation()
        interrupted.status = 'interrupted'
        const protocol = { schemaVersion: 1, mode: 'blocking', purpose: 'clarification' }
        const question = {
            id: 'scope',
            header: '分析',
            question: '请选择范围',
            options: [
                { label: '本月', description: '' },
                { label: '全年', description: '' }
            ]
        }
        const input = (args: object) => ({
            name: 'tools',
            interrupts: [{ value: { clientToolCalls: [{ name: 'request_user_input', args }] } }]
        })
        interrupted.operation = {
            tasks: [
                input({ ...protocol, questions: [question, { ...question, id: 'budget', question: '请选择预算' }] }),
                input({
                    ...protocol,
                    title: '统计范围',
                    description: '补充资料',
                    fields: [{ id: 'scope', type: 'text', label: '范围' }]
                }),
                {
                    name: 'confirm_plan',
                    interrupts: [{ value: { actionRequests: [{ name: 'confirm_plan', args: {} }] } }]
                }
            ]
        }
        expect((await service.getSnapshot(interrupted)).pending).toEqual({
            items: [
                expect.objectContaining({ kind: 'user_input', title: '请选择范围', description: '请选择预算' }),
                expect.objectContaining({ kind: 'user_input', title: '统计范围', description: '补充资料' }),
                expect.objectContaining({ kind: 'approval', title: 'confirm_plan' })
            ],
            total: 3
        })
    })

    it('does not project text from malformed questions into a pending title', async () => {
        const interrupted = conversation()
        interrupted.status = 'interrupted'
        interrupted.operation = {
            tasks: [
                {
                    name: 'request_user_input',
                    interrupts: [
                        {
                            value: {
                                clientToolCalls: [
                                    { name: 'request_user_input', args: { questions: [{ question: 'PRIVATE' }] } }
                                ]
                            }
                        }
                    ]
                }
            ]
        }
        const { pending } = await createEmptyService().getSnapshot(interrupted)
        expect(pending.items[0].kind).toBe('user_input')
        expect(JSON.stringify(pending)).not.toContain('PRIVATE')
    })

    it('does not expose stale operation tasks after the conversation becomes idle', async () => {
        const service = createEmptyService()
        const idleConversation = conversation()
        idleConversation.operation = {
            tasks: [{ name: 'request_user_input', interrupts: [] }]
        }

        const result = await service.getSnapshot(idleConversation)

        expect(result.pending).toEqual({ items: [], total: 0 })
    })
})

function createEmptyService() {
    return new ChatTaskSummaryService(
        {
            findAllInOrganizationOrTenant: jest.fn(() => Promise.resolve({ items: [], total: 0 })),
            filterAuthorizedFileRelations: jest.fn(async (message) => message),
            save: jest.fn()
        } as never,
        { getByConversationId: jest.fn(() => Promise.resolve(null)) } as never,
        { findAllInOrganizationOrTenant: jest.fn(() => Promise.resolve({ items: [], total: 0 })) } as never,
        { find: jest.fn(() => Promise.resolve([])) } as never
    )
}

function conversation(): ChatConversation {
    return {
        id: 'conversation-1',
        threadId: 'thread-1',
        xpertId: 'xpert-1',
        status: 'idle',
        updatedAt: new Date('2026-07-13T06:00:00.000Z')
    } as ChatConversation
}
