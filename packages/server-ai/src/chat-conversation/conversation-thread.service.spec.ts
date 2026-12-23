import * as quotaPolicy from '../shared/volume/storage-quota-policy'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AppPlatformDelivery } from '../plugin-resource/app-platform/app-platform-delivery.entity'
import { QueryBus } from '@nestjs/cqrs'
import { threadGraphRevision } from './thread-run-control.service'
import { ConflictException } from '@nestjs/common'
import { DataSource, EntityManager, Repository } from 'typeorm'
import { ChatMessage } from '../chat-message/chat-message.entity'
import { CopilotCheckpoint } from '../copilot-checkpoint/copilot-checkpoint.entity'
import { CopilotCheckpointWrites } from '../copilot-checkpoint/writes/writes.entity'
import { ChatConversation } from './conversation.entity'
import { ChatConversationGoal } from './goal/conversation-goal.entity'
import { ChatConversationThread } from './conversation-thread.entity'
import { ChatConversationThreadService } from './conversation-thread.service'
import { SideChatForkService } from './side-chat-fork.service'

describe('ChatConversationThreadService', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
    })
    afterEach(() => jest.restoreAllMocks())
    function createService({
        threadRepository = {},
        messageRepository = {},
        conversationRepository = {},
        dataSource = {},
        queryBus = { execute: jest.fn().mockResolvedValue({ graph: { nodes: [], connections: [] } }) }
    }: {
        threadRepository?: Partial<Repository<ChatConversationThread>>
        messageRepository?: Partial<Repository<ChatMessage>>
        conversationRepository?: Partial<Repository<ChatConversation>>
        dataSource?: Partial<DataSource>
        queryBus?: Partial<QueryBus>
    } = {}) {
        return new ChatConversationThreadService(
            threadRepository as Repository<ChatConversationThread>,
            messageRepository as Repository<ChatMessage>,
            conversationRepository as Repository<ChatConversation>,
            dataSource as DataSource,
            {} as SideChatForkService,
            queryBus as QueryBus
        )
    }

    it('includes call receipts in display history without adding them to model ancestry', async () => {
        const call = { id: 'call-1', createdAt: new Date('2026-10-05T01:01:17Z') }
        const query = {
            select: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            addOrderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([call])
        }
        const service = createService({
            messageRepository: {
                createQueryBuilder: jest.fn().mockReturnValue(query),
                find: jest.fn().mockResolvedValue([call])
            }
        })
        jest.spyOn(service, 'requireByThreadId').mockResolvedValue({
            threadId: 'thread-1',
            conversationId: 'conversation-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            headMessageId: null
        } as ChatConversationThread)
        expect(await service.findVisibleMessages('thread-1')).toEqual({ items: [], total: 0 })
        expect(query.getMany).not.toHaveBeenCalled()
        expect(await service.findVisibleMessages('thread-1', { includeCallEvents: true })).toEqual({
            items: [call],
            total: 1
        })
        expect(query.where).toHaveBeenCalledWith(
            expect.stringContaining('createdInThreadId'),
            expect.objectContaining({ conversationId: 'conversation-1', threadId: 'thread-1' })
        )
        expect(query.andWhere).toHaveBeenCalledWith(
            expect.stringContaining('tenantId'),
            expect.objectContaining({ tenantId: 'tenant-1', organizationId: 'org-1' })
        )
    })

    it.each([
        { messageEnvelope: { version: 1, source: { type: 'voice', sessionId: 'session' }, presentation: 'runtime' } },
        {
            messageEnvelope: {
                version: 1,
                source: { type: 'agent', xpertId: 'sender', agentKey: 'worker' },
                presentation: 'runtime'
            }
        }
    ])('hides runtime inputs before pagination but retains them for retry: %j', async (envelopeFields) => {
        const internal = Object.assign(new ChatMessage(), {
            id: 'internal',
            role: 'human',
            content: 'Internal delegation envelope',
            ...envelopeFields
        })
        const answer = Object.assign(new ChatMessage(), { id: 'answer', role: 'ai', parentId: internal.id })
        const find = jest.fn().mockResolvedValue([answer])
        const service = createService({
            messageRepository: {
                findOne: jest.fn().mockResolvedValue(answer),
                find,
                query: jest.fn().mockResolvedValue([internal, answer])
            }
        })
        jest.spyOn(service, 'requireByThreadId').mockResolvedValue(
            Object.assign(new ChatConversationThread(), {
                threadId: 'thread',
                conversationId: 'conversation',
                headMessageId: answer.id
            })
        )
        expect(await service.findVisibleMessages('thread', { take: 1 })).toEqual({ items: [answer], total: 1 })
        expect(find.mock.calls[0][0].where.id).toEqual(expect.objectContaining({ _value: ['answer'] }))
        find.mockResolvedValue([internal, answer])
        await service.hydrateConversationMessages(
            Object.assign(new ChatConversation(), { id: 'conversation' }),
            'thread'
        )
        expect(find.mock.calls[2][0].where.id).toEqual(expect.objectContaining({ _value: ['internal', 'answer'] }))
    })

    it.each(['pausing', 'paused', 'interrupted'])('blocks automatic or user run admission while %s', async (status) => {
        const thread = {
            id: 'row',
            threadId: 'thread',
            status,
            ...(status === 'interrupted' ? { operation: { tasks: [] } } : {})
        } as ChatConversationThread
        const save = jest.fn()
        const manager = {
            query: jest.fn(),
            getRepository: (entity: unknown) =>
                entity === AppPlatformDelivery ? { find: async () => [] } : { findOne: async () => thread },
            save
        }
        const service = createService({
            dataSource: {
                transaction: async (work: (entityManager: EntityManager) => Promise<unknown>) =>
                    work(manager as unknown as EntityManager)
            } as DataSource
        })
        jest.spyOn(service, 'requireByThreadId').mockResolvedValue(thread)
        await expect(service.claimForRun('thread', jest.fn())).rejects.toBeInstanceOf(ConflictException)
        expect(save).not.toHaveBeenCalled()
        expect(thread.status).toBe(status)
    })

    it.each([
        { used: 100, active: 0, rejected: 413 },
        { used: 20, active: 2, rejected: 429 },
        { used: 20, active: 0, rejected: null }
    ])('applies account admission before claiming an idle thread: %j', async ({ used, active, rejected }) => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization')
        jest.spyOn(quotaPolicy, 'enforcesStorageQuota').mockReturnValue(true)
        const thread = { id: 'row', threadId: 'thread', status: 'idle' } as ChatConversationThread
        const events: string[] = []
        const threads = {
            findOne: jest.fn(async () => {
                events.push('thread-lock')
                return thread
            }),
            countBy: jest.fn().mockResolvedValue(active)
        }
        const accounts = {
            find: jest.fn().mockResolvedValue([
                {
                    tenantId: 'tenant',
                    userId: 'user',
                    organizationId: 'organization',
                    configuration: {
                        definition: { entitlements: { defaultPlanRef: 'trial' } },
                        environment: { plans: { trial: { maxStorageBytes: 100, maxConcurrentRuns: 2 } } }
                    }
                }
            ])
        }
        const manager = {
            query: jest.fn(async (sql: string) => {
                if (sql.includes('pg_advisory_xact_lock')) {
                    events.push('account-lock')
                    return []
                }
                if (sql.includes('app_platform_storage_grant')) return [{ bytes: null }]
                return [{ externalBytes: used, databaseBytes: 0, measuredAt: new Date() }]
            }),
            getRepository: (entity: unknown) =>
                entity === AppPlatformDelivery
                    ? accounts
                    : entity === ChatConversationThread
                      ? threads
                      : { findOne: async () => null },
            save: jest.fn(async () => thread)
        }
        const service = createService({
            dataSource: {
                transaction: async (work: (m: EntityManager) => Promise<unknown>) =>
                    work(manager as unknown as EntityManager)
            } as DataSource
        })
        jest.spyOn(service, 'requireByThreadId').mockResolvedValue(thread)
        const reserve = jest.fn(async () => {
            events.push('reserve')
        })
        if (rejected) {
            await expect(service.claimForRun('thread', reserve)).rejects.toMatchObject({ status: rejected })
            expect(threads.findOne).not.toHaveBeenCalled()
            expect(manager.save).not.toHaveBeenCalled()
            expect(thread.status).toBe('idle')
        } else {
            await expect(service.claimForRun('thread', reserve)).resolves.toBe(thread)
            expect(events).toEqual(['account-lock', 'thread-lock', 'reserve'])
            expect(reserve).toHaveBeenCalledWith(manager, thread)
            expect(thread.status).toBe('busy')
        }
        expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('app_platform_storage_usage'), [
            'tenant',
            'organization'
        ])
    })

    it('creates a primary thread at the latest legacy message and attaches its conversation', async () => {
        const conversation = {
            id: 'conversation-1',
            threadId: 'root-thread',
            status: 'idle'
        } as ChatConversation
        const service = createService({
            messageRepository: {
                findOne: jest.fn().mockResolvedValue({ id: 'message-2' })
            }
        })
        jest.spyOn(service, 'findByThreadId').mockResolvedValue(null)
        jest.spyOn(service, 'create').mockResolvedValue({
            id: 'thread-row-1',
            threadId: 'root-thread'
        } as ChatConversationThread)

        const thread = await service.ensurePrimary(conversation)

        expect(service.create).toHaveBeenCalledWith(
            expect.objectContaining({
                conversationId: 'conversation-1',
                threadId: 'root-thread',
                headMessageId: 'message-2',
                metadata: { primary: true }
            })
        )
        expect(thread.conversation).toBe(conversation)
    })

    it('loads only the root-to-head ancestor path for a derived thread', async () => {
        const find = jest.fn().mockResolvedValue([{ id: 'message-3', parentId: 'message-1' }, { id: 'message-1' }])
        const query = jest.fn().mockResolvedValue([{ id: 'message-1' }, { id: 'message-3', parentId: 'message-1' }])
        const service = createService({
            messageRepository: {
                findOne: jest.fn().mockResolvedValue({ id: 'message-3' }),
                find,
                query
            } as Partial<Repository<ChatMessage>>
        })
        jest.spyOn(service, 'requireByThreadId').mockResolvedValue({
            threadId: 'side-thread',
            conversationId: 'conversation-1',
            headMessageId: 'message-3'
        } as ChatConversationThread)

        const page = await service.findVisibleMessages('side-thread')

        expect(page.total).toBe(2)
        expect(page.items.map((message) => message.id)).toEqual(['message-1', 'message-3'])
        expect(find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    conversationId: 'conversation-1'
                })
            })
        )
        const where = find.mock.calls[0][0].where
        expect(where.id).toEqual(expect.objectContaining({ _value: ['message-1', 'message-3'] }))
    })

    it.each(['message-1', 'outside-thread'])(
        'intersects the requested message %s with the visible thread path',
        async (id) => {
            const find = jest.fn().mockResolvedValue([])
            const service = createService({
                messageRepository: {
                    findOne: jest.fn().mockResolvedValue({ id: 'message-3' }),
                    find,
                    query: jest
                        .fn()
                        .mockResolvedValue([{ id: 'message-1' }, { id: 'message-3', parentId: 'message-1' }])
                } as Partial<Repository<ChatMessage>>
            })
            jest.spyOn(service, 'requireByThreadId').mockResolvedValue({
                threadId: 'thread',
                conversationId: 'conversation-1',
                headMessageId: 'message-3'
            } as ChatConversationThread)
            await service.findVisibleMessages('thread', { where: { id, role: 'human' }, take: 1 })
            expect(find.mock.calls[0][0].where).toMatchObject({
                conversationId: 'conversation-1',
                role: 'human',
                id: {
                    _type: 'and',
                    _value: [
                        { _type: 'in', _value: ['message-1', 'message-3'] },
                        { _type: 'equal', _value: id }
                    ]
                }
            })
        }
    )

    it('rejects a fork while the source thread is busy under the transaction lock', async () => {
        const source = {
            id: 'source-row',
            threadId: 'root-thread',
            conversation: { id: 'conversation-1' }
        } as ChatConversationThread
        const threadRepository = {
            findOne: jest.fn().mockResolvedValue({ ...source, status: 'busy' })
        }
        const manager = {
            getRepository: jest.fn().mockReturnValue(threadRepository)
        }
        const dataSource = {
            transaction: jest.fn(async (work: (transactionManager: typeof manager) => Promise<unknown>) =>
                work(manager)
            )
        } as unknown as Partial<DataSource>
        const service = createService({ dataSource })
        jest.spyOn(service, 'requireByThreadId').mockResolvedValue(source)

        await expect(service.copyThread('root-thread')).rejects.toBeInstanceOf(ConflictException)
        expect(threadRepository.findOne).toHaveBeenCalledWith(
            expect.objectContaining({ lock: { mode: 'pessimistic_write' } })
        )
    })

    it('returns the existing side chat on a retry even when the source has started another run', async () => {
        const source = Object.assign(new ChatConversationThread(), {
            id: 'source',
            threadId: 'root',
            conversationId: 'conversation',
            status: 'busy',
            conversation: { id: 'conversation' }
        })
        const existing = Object.assign(new ChatConversationThread(), {
            threadId: 'side',
            forkedFromMessageId: 'head',
            metadata: { purpose: 'side-chat', forkRequestId: 'retry' }
        })
        const lookup = {
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(existing)
        }
        const repository = {
            findOne: jest.fn().mockResolvedValue(source),
            createQueryBuilder: jest.fn().mockReturnValue(lookup)
        }
        const manager = { getRepository: jest.fn().mockReturnValue(repository) }
        const service = createService({
            dataSource: { transaction: jest.fn(async (work) => work(manager)) } as unknown as Partial<DataSource>
        })
        jest.spyOn(service, 'requireByThreadId').mockResolvedValue(source)
        expect(await service.copyThread('root', { requestId: 'retry' })).toBe(existing)
        expect(source.status).toBe('busy')
    })

    it('forks at the source head and copies checkpoint, writes, and goal state', async () => {
        const source = {
            id: 'source-row',
            threadId: 'root-thread',
            conversationId: 'conversation-1',
            headMessageId: 'message-8',
            status: 'idle',
            tenantId: 'tenant-1',
            organizationId: 'organization-1',
            conversation: { id: 'conversation-1', threadId: 'root-thread' }
        } as ChatConversationThread
        const createdSnapshots: unknown[] = []
        const threadRepository = {
            findOne: jest.fn().mockResolvedValue(source),
            create: jest.fn((value) => value)
        }
        const heads = {
            select: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            distinctOn: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            addOrderBy: jest.fn().mockReturnThis(),
            getMany: jest
                .fn()
                .mockResolvedValue([{ thread_id: 'root-thread', checkpoint_id: 'checkpoint-1', checkpoint_ns: '' }])
        }
        const checkpointRepository = {
            createQueryBuilder: () => heads,
            find: jest.fn().mockResolvedValue([
                {
                    thread_id: 'root-thread',
                    checkpoint_id: 'checkpoint-1',
                    checkpoint_ns: '',
                    metadata: Buffer.from('{"source":"loop","step":1,"parents":{}}')
                }
            ]),
            create: jest.fn((value) => {
                createdSnapshots.push(value)
                return value
            })
        }
        const writesRepository = {
            find: jest.fn().mockResolvedValue([{ checkpoint_id: 'checkpoint-1', task_id: 'task-1', idx: 0 }]),
            create: jest.fn((value) => {
                createdSnapshots.push(value)
                return value
            })
        }
        const goalRepository = {
            findOne: jest.fn().mockResolvedValue({
                conversationId: 'conversation-1',
                threadId: 'root-thread',
                objective: 'Investigate the quote',
                status: 'active'
            }),
            create: jest.fn((value) => {
                createdSnapshots.push(value)
                return value
            })
        }
        const manager = {
            getRepository: jest.fn((entity: unknown) => {
                if (entity === ChatConversationThread) return threadRepository
                if (entity === CopilotCheckpoint) return checkpointRepository
                if (entity === CopilotCheckpointWrites) return writesRepository
                if (entity === ChatConversationGoal) return goalRepository
                throw new Error('Unexpected repository')
            }),
            save: jest.fn(async (...args: unknown[]) => {
                const value = args.length === 2 ? args[1] : args[0]
                return Array.isArray(value) ? value : { id: 'saved-row', ...(value as object) }
            })
        }
        const service = createService({
            dataSource: {
                transaction: jest.fn(async (work: (transactionManager: typeof manager) => Promise<unknown>) =>
                    work(manager)
                )
            } as unknown as Partial<DataSource>
        })
        jest.spyOn(service, 'requireByThreadId').mockResolvedValue(source)

        const child = await service.copyThread('root-thread')

        expect(child).toMatchObject({
            parentThreadId: 'root-thread',
            headMessageId: 'message-8',
            forkedFromMessageId: 'message-8',
            status: 'idle',
            metadata: { purpose: 'side-chat', primary: false }
        })
        expect(child.threadId).not.toBe('root-thread')
        expect(createdSnapshots).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ thread_id: child.threadId, checkpoint_id: 'checkpoint-1' }),
                expect.objectContaining({ thread_id: child.threadId, task_id: 'task-1' }),
                expect.objectContaining({
                    conversationId: 'conversation-1',
                    threadId: child.threadId,
                    objective: 'Investigate the quote'
                })
            ])
        )
    })
    it.each([true, false])(
        'edits the selected historical input while its source is running (checkpoint: %s)',
        async (hasCheckpoint) => {
            const source = {
                id: 'row',
                threadId: 'source',
                conversationId: 'conversation',
                status: 'busy',
                headMessageId: 'latest-ai',
                conversation: { id: 'conversation', xpertId: 'assistant' },
                tenantId: 'tenant',
                organizationId: 'org'
            } as ChatConversationThread
            const messages = [
                { id: 'first-input', role: 'human', parentId: null },
                {
                    id: 'edited-input',
                    role: 'human',
                    parentId: hasCheckpoint ? 'previous-ai' : null,
                    inputCheckpoint: {
                        version: 1,
                        graphRevision: threadGraphRevision({ nodes: [], connections: [] }),
                        checkpoint: hasCheckpoint
                            ? {
                                  threadId: 'ancestor',
                                  checkpointNs: '',
                                  checkpointId: 'before-edit'
                              }
                            : null
                    }
                }
            ] as ChatMessage[]
            let savedBranch: ChatConversationThread
            const forkLookup = {
                where: jest.fn(() => forkLookup),
                andWhere: jest.fn(() => forkLookup),
                getOne: jest.fn(async () => savedBranch ?? null)
            }
            const threads = {
                findOne: jest.fn(async () => source),
                createQueryBuilder: jest.fn(() => forkLookup),
                create: jest.fn((value) => value)
            }
            const checkpoints = {
                find: jest.fn(async ({ where }: { where: { checkpoint_ns: string; checkpoint_id: string } }) => {
                    const root = where.checkpoint_ns === '' && where.checkpoint_id === 'before-edit'
                    if (!root && !(where.checkpoint_ns === 'child' && where.checkpoint_id === 'child-input')) return []
                    return [
                        {
                            thread_id: 'ancestor',
                            checkpoint_ns: where.checkpoint_ns,
                            checkpoint_id: where.checkpoint_id,
                            metadata: Buffer.from(
                                JSON.stringify({
                                    source: 'loop',
                                    step: 1,
                                    parents: root ? { child: 'child-input' } : {}
                                })
                            ),
                            parent_id: 'expired-step',
                            checkpoint: { value: root ? 'before' : 'child state' }
                        }
                    ]
                }),
                create: jest.fn((value) => value)
            }
            const conversation = { id: 'conversation', threadId: 'source' }
            const conversations = {
                findOne: jest.fn(async () => conversation),
                save: jest.fn(async (value: typeof conversation) => {
                    Object.assign(conversation, value)
                    return conversation
                })
            }
            const manager = {
                getRepository: jest.fn((entity) => {
                    if (entity === ChatConversationThread) return threads
                    if (entity === CopilotCheckpoint) return checkpoints
                    if (entity === ChatConversation) return conversations
                    throw new Error('Editing must not copy writes, goals, or the latest snapshot')
                }),
                save: jest.fn(async (...args) => {
                    if (args.length === 1) savedBranch = args[0]
                    return args[args.length - 1]
                })
            }
            const service = createService({
                dataSource: { transaction: async (work) => work(manager) } as unknown as DataSource
            })
            jest.spyOn(service, 'requireByThreadId').mockResolvedValue(source)
            jest.spyOn(service, 'findVisibleMessages').mockResolvedValue({ items: messages, total: 2 })
            const branch = await service.copyThread('source', { beforeMessageId: 'edited-input', requestId: 'request' })
            expect(branch).toMatchObject({
                parentThreadId: 'source',
                headMessageId: hasCheckpoint ? 'previous-ai' : null,
                forkedFromMessageId: 'edited-input',
                status: 'idle',
                metadata: {
                    purpose: 'message-edit',
                    forkGraphRevision: threadGraphRevision({ nodes: [], connections: [] })
                }
            })
            expect(source.status).toBe('busy')
            expect(source.headMessageId).toBe('latest-ai')
            // Preparing a branch is not admission: a later graph check can still reject it.
            expect(conversations.save).not.toHaveBeenCalled()
            expect(conversation.threadId).toBe('source')
            expect(branch.conversation).toMatchObject({ id: 'conversation' })
            if (hasCheckpoint) {
                expect(checkpoints.find).toHaveBeenCalledWith({
                    take: 2,
                    where: {
                        thread_id: 'ancestor',
                        checkpoint_ns: '',
                        checkpoint_id: 'before-edit',
                        tenantId: 'tenant',
                        organizationId: 'org'
                    }
                })
                expect(checkpoints.find).toHaveBeenCalledTimes(2)
                expect(
                    checkpoints.create.mock.calls.map(([row]) => [
                        row.thread_id,
                        row.checkpoint_ns,
                        row.checkpoint_id,
                        row.parent_id
                    ])
                ).toEqual([
                    [branch.threadId, '', 'before-edit', null],
                    [branch.threadId, 'child', 'child-input', null]
                ])
            } else expect(checkpoints.find).not.toHaveBeenCalled()
            const saves = manager.save.mock.calls.length
            expect(await service.copyThread('source', { beforeMessageId: 'edited-input', requestId: 'request' })).toBe(
                branch
            )
            expect(manager.save).toHaveBeenCalledTimes(saves)
            expect(forkLookup.andWhere).toHaveBeenCalledWith(`thread.metadata ->> 'forkRequestId' = :requestId`, {
                requestId: 'request'
            })
            await expect(service.copyThread('source', { beforeMessageId: 'invisible-input' })).rejects.toBeInstanceOf(
                ConflictException
            )
            await expect(service.copyThread('source', { beforeMessageId: 'first-input' })).rejects.toBeInstanceOf(
                ConflictException
            )
        }
    )
    it('rejects graph drift before opening a branch transaction', async () => {
        const transaction = jest.fn()
        const service = createService({ dataSource: { transaction } })
        jest.spyOn(service, 'requireByThreadId').mockResolvedValue({
            threadId: 'source',
            conversationId: 'conversation',
            conversation: { xpertId: 'assistant' }
        } as ChatConversationThread)
        jest.spyOn(service, 'findVisibleMessages').mockResolvedValue({
            total: 1,
            items: [
                {
                    id: 'human',
                    role: 'human',
                    inputCheckpoint: { version: 1, graphRevision: 'old', checkpoint: null }
                } as ChatMessage
            ]
        })
        await expect(service.copyThread('source', { beforeMessageId: 'human' })).rejects.toMatchObject({
            response: { code: 'conversation_graph_changed' }
        })
        expect(transaction).not.toHaveBeenCalled()
    })
})
