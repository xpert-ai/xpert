// Exercise real TypeORM closure-table writes and legacy parentId-only history in an isolated PostgreSQL schema.
import { randomUUID } from 'node:crypto'
import { BadRequestException, ConflictException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { EntitySchema, Repository } from 'typeorm'
import { XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { StorageFile, User } from '@xpert-ai/server-core'
import { mcpTestDatabase } from '../mcp-publication/testing/database'
import { publication, principal } from '../mcp-publication/testing/fixtures'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../chat-conversation/conversation-thread.entity'
import { ChatConversationThreadService } from '../chat-conversation/conversation-thread.service'
import { SideChatForkService } from '../chat-conversation/side-chat-fork.service'
import { ChatMessage } from './chat-message.entity'
import { ChatMessageService } from './chat-message.service'
import { ChatMessageUpsertCommand } from './commands/upsert.command'
import { ChatMessageUpsertHandler } from './commands/handlers/upsert.handler'
import { readMessageAncestry, readMessagePath } from './message-ancestry'
import { ExecutionControl } from '../execution-control/execution-control.entity'
import { MessageCheckpointService } from '../chat-conversation/message-checkpoint.service'
import { CopilotCheckpoint } from '../copilot-checkpoint/copilot-checkpoint.entity'
import { ConversationFileLink } from '../file-understanding/entities/conversation-file-link.entity'
import { ConversationAgentRunsService } from '../ai/conversation-agent-runs.service'
import { branchMessagePathHash } from './message-branching'
import { runWithCapturedRequestContext } from '../shared/request-context'

const url = process.env.XPERT_MESSAGE_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
integration('message parent persistence and visible history', () => {
    let fixture: Awaited<ReturnType<typeof mcpTestDatabase>>
    let messages: ChatMessageService
    let handler: ChatMessageUpsertHandler
    let threads: ChatConversationThreadService
    const scope = { tenantId: publication().tenantId, organizationId: publication().organizationId }
    const conversationId = randomUUID()
    const uuid = { type: 'uuid' as const }
    const nullableUuid = { ...uuid, nullable: true }
    const text = { type: 'varchar' as const, nullable: true }

    beforeAll(async () => {
        fixture = await mcpTestDatabase(url, [
            new EntitySchema({
                name: 'MessageScopeTenant',
                tableName: 'tenant',
                columns: { id: { ...uuid, primary: true } }
            }),
            ExecutionControl,
            new EntitySchema<ChatConversationThread>({
                name: 'ChatConversationThread',
                target: ChatConversationThread,
                tableName: 'chat_conversation_thread',
                columns: {
                    threadId: { type: 'varchar', primary: true },
                    tenantId: uuid,
                    organizationId: nullableUuid,
                    metadata: { type: 'jsonb', nullable: true },
                    runControl: { type: 'jsonb', nullable: true }
                }
            }),
            new EntitySchema<ChatConversation>({
                name: 'ChatConversation',
                target: ChatConversation,
                tableName: 'chat_conversation',
                columns: { id: { ...uuid, primary: true }, tenantId: uuid, organizationId: nullableUuid }
            }),
            new EntitySchema<ConversationFileLink>({
                name: 'ConversationFileLink',
                target: ConversationFileLink,
                tableName: 'conversation_file_link',
                columns: {
                    id: { ...uuid, primary: true, generated: 'uuid' },
                    tenantId: uuid,
                    organizationId: nullableUuid,
                    conversationId: uuid,
                    fileAssetId: uuid
                }
            }),
            new EntitySchema<StorageFile>({
                name: 'StorageFile',
                target: StorageFile,
                columns: { id: { ...uuid, primary: true, generated: 'uuid' } }
            }),
            new EntitySchema<ChatMessage>({
                name: 'ChatMessage',
                target: ChatMessage,
                tableName: 'chat_message',
                trees: [{ type: 'closure-table' }],
                columns: {
                    id: { ...uuid, primary: true, generated: 'uuid' },
                    ...{ tenantId: uuid, organizationId: nullableUuid, conversationId: uuid, parentId: nullableUuid },
                    createdAt: { type: 'timestamptz', createDate: true },
                    updatedAt: { type: 'timestamptz', updateDate: true },
                    deletedAt: { type: 'timestamptz', deleteDate: true, nullable: true },
                    role: text,
                    status: text,
                    createdInThreadId: text,
                    executionId: nullableUuid,
                    reasoning: { type: 'jsonb', nullable: true },
                    outputCheckpoint: { type: 'jsonb', nullable: true },
                    content: { type: 'jsonb', nullable: true },
                    references: { type: 'jsonb', nullable: true },
                    thirdPartyMessage: { type: 'jsonb', nullable: true },
                    taskSummary: { type: 'jsonb', nullable: true },
                    messageEnvelope: { type: 'jsonb', nullable: true }
                },
                relations: {
                    tenant: { target: 'MessageScopeTenant', type: 'many-to-one', joinColumn: { name: 'tenantId' } },
                    parent: {
                        target: 'ChatMessage',
                        type: 'many-to-one',
                        treeParent: true,
                        joinColumn: { name: 'parentId' }
                    },
                    children: { target: 'ChatMessage', type: 'one-to-many', treeChildren: true, inverseSide: 'parent' },
                    attachments: { target: 'StorageFile', type: 'many-to-many', joinTable: true },
                    fileAssets: { target: 'StorageFile', type: 'many-to-many', joinTable: true }
                }
            })
        ])
        await fixture.db.getRepository(ChatConversation).save({ id: conversationId, ...scope })
        const bus = Object.create(CommandBus.prototype) as CommandBus,
            queryBus = Object.create(QueryBus.prototype) as QueryBus
        messages = new ChatMessageService(fixture.db.getRepository(ChatMessage), bus, queryBus)
        handler = new ChatMessageUpsertHandler(messages, fixture.db.getRepository(ChatMessage))
        threads = new ChatConversationThreadService(
            fixture.db.getRepository(ChatConversationThread),
            fixture.db.getRepository(ChatMessage),
            fixture.db.getRepository(ChatConversation),
            fixture.db,
            {} as SideChatForkService,
            queryBus
        )
    })
    afterAll(async () => {
        jest.restoreAllMocks()
        await fixture?.close()
    })

    const execute = (command: ChatMessageUpsertCommand) =>
        runWithCapturedRequestContext(
            {
                user: Object.assign(new User(), { id: principal().subjectId, tenantId: scope.tenantId }),
                headers: { 'organization-id': scope.organizationId, 'x-scope-level': 'organization' }
            },
            () => handler.execute(command)
        )

    const create = (parentId?: string) =>
        execute(
            new ChatMessageUpsertCommand({
                conversationId,
                role: 'ai',
                content: 'Parent-chain regression',
                ...(parentId ? { parentId } : {})
            })
        )
    const selectHead = (head: ChatMessage) => {
        jest.spyOn(threads, 'requireByThreadId').mockResolvedValue(
            Object.assign(new ChatConversationThread(), {
                ...scope,
                conversationId: head.conversationId,
                threadId: 'selected-thread',
                headMessageId: head.id
            })
        )
    }

    it('persists a three-message parentId chain in the closure table and paginates the visible branch', async () => {
        const root = await create(),
            child = await create(root.id),
            head = await create(child.id)
        await create(root.id) // A sibling is not visible from the selected head.
        const ancestors = await fixture.db.getTreeRepository(ChatMessage).findAncestors(head)
        expect(new Set(ancestors.map((m) => m.id))).toEqual(new Set([root.id, child.id, head.id]))
        selectHead(head)
        const page = await threads.findVisibleMessages('selected-thread', { skip: 1, take: 1 })
        expect(page.total).toBe(3)
        expect(page.items.map((m) => m.id)).toEqual([child.id])
        const descending = await threads.findVisibleMessages('selected-thread', {
            order: { createdAt: 'DESC' },
            take: 2
        })
        expect(descending.items.map((m) => m.id)).toEqual([head.id, child.id])
    })

    it('loads existing parentId-only records even when the closure table lacks their ancestors', async () => {
        const root = await create()
        const head = await fixture.db
            .getRepository(ChatMessage)
            .save({ ...scope, conversationId, parentId: root.id, role: 'ai' })
        expect((await fixture.db.getTreeRepository(ChatMessage).findAncestors(head)).map((m) => m.id)).toEqual([
            head.id
        ])
        selectHead(head)
        expect((await threads.findVisibleMessages('selected-thread')).items.map((m) => m.id)).toEqual([
            root.id,
            head.id
        ])
    })

    it('keeps runtime inputs hidden before pagination while retaining them for runtime hydration', async () => {
        const root = await create()
        await fixture.db.getRepository(ChatMessage).update(root.id, {
            messageEnvelope: {
                version: 1,
                source: { type: 'agent', xpertId: randomUUID(), agentKey: 'worker' },
                presentation: 'runtime'
            }
        })
        const head = await create(root.id)
        selectHead(head)
        expect((await threads.findVisibleMessages('selected-thread', { take: 1 })).items.map((m) => m.id)).toEqual([
            head.id
        ])
        expect((await threads.findVisibleMessages('selected-thread', { includeRuntimeMessages: true })).total).toBe(2)
    })

    it.each(['conversation', 'organization', 'tenant'] as const)(
        'rejects a %s parent outside the authorized scope',
        async (kind) => {
            const parent = await create()
            const column =
                kind === 'conversation' ? 'conversationId' : kind === 'organization' ? 'organizationId' : 'tenantId'
            const foreignId = randomUUID()
            if (kind === 'tenant') await fixture.db.query('INSERT INTO tenant(id) VALUES ($1)', [foreignId])
            await fixture.db.getRepository(ChatMessage).update(parent.id, { [column]: foreignId })
            await expect(create(parent.id)).rejects.toBeInstanceOf(BadRequestException)
            const head = await fixture.db
                .getRepository(ChatMessage)
                .save({ ...scope, conversationId, parentId: parent.id, role: 'ai' })
            await expect(
                readMessageAncestry(fixture.db.getRepository(ChatMessage), { ...scope, conversationId }, head.id)
            ).rejects.toBeInstanceOf(ConflictException)
        }
    )

    it('rejects self-parenting and reparenting below a descendant before changing the stored edge', async () => {
        const root = await create(),
            child = await create(root.id)
        for (const parentId of [root.id, child.id]) {
            await expect(
                execute(new ChatMessageUpsertCommand({ id: root.id, conversationId, parentId }))
            ).rejects.toBeInstanceOf(BadRequestException)
        }
        expect((await fixture.db.getRepository(ChatMessage).findOneByOrFail({ id: root.id })).parentId).toBeNull()
    })

    it('maintains relation indexes when reparenting or explicitly detaching a leaf', async () => {
        const first = await create(),
            second = await create(),
            child = await create(first.id)
        await execute(new ChatMessageUpsertCommand({ id: child.id, conversationId, parentId: second.id }))
        expect(
            new Set((await fixture.db.getTreeRepository(ChatMessage).findAncestors(child)).map((m) => m.id))
        ).toEqual(new Set([second.id, child.id]))
        await execute(new ChatMessageUpsertCommand({ id: child.id, conversationId, parentId: null }))
        expect((await fixture.db.getTreeRepository(ChatMessage).findAncestors(child)).map((m) => m.id)).toEqual([
            child.id
        ])
    })

    it.each(['missing-head', 'cycle', 'deleted'] as const)(
        'fails closed for a %s ancestor without returning partial history',
        async (kind) => {
            const root = await create(),
                child = await create(root.id)
            if (kind === 'cycle') await fixture.db.getRepository(ChatMessage).update(root.id, { parentId: child.id })
            else if (kind === 'deleted') await fixture.db.getRepository(ChatMessage).softDelete(root.id)
            else child.id = randomUUID()
            selectHead(child)
            await expect(threads.findVisibleMessages('selected-thread')).rejects.toBeInstanceOf(ConflictException)
        }
    )
    it('serializes concurrent reciprocal reparenting on independent database connections', async () => {
        const first = await create(),
            second = await create()
        const blocker = fixture.db.createQueryRunner()
        await blocker.connect()
        await blocker.startTransaction()
        await blocker.manager.getRepository(ChatConversation).findOne({
            where: { id: conversationId },
            lock: { mode: 'pessimistic_write' }
        })
        const results = Promise.allSettled([
            execute(new ChatMessageUpsertCommand({ id: first.id, parentId: second.id })),
            execute(new ChatMessageUpsertCommand({ id: second.id, parent: { id: first.id } }))
        ])
        try {
            // Both mutations must reach the database lock before either is allowed to validate and save.
            const deadline = Date.now() + 10000
            let waiting = 0
            while (waiting < 2 && Date.now() < deadline) {
                const rows: { count: string }[] = await fixture.db.query(`
                    SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
                    AND wait_event_type = 'Lock' AND query LIKE '%chat_conversation%FOR UPDATE%'
                `)
                waiting = Number(rows[0].count)
                if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 10))
            }
            expect(waiting).toBe(2)
        } finally {
            await blocker.commitTransaction()
            await blocker.release()
            await results
        }
        const settled = await results
        expect(settled.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
        const rejected = settled.find((result) => result.status === 'rejected')
        expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(BadRequestException)
        for (const message of [first, second]) {
            const path = await readMessageAncestry(fixture.db.getRepository(ChatMessage), message, message.id)
            expect(new Set(path.map((item) => item.id)).size).toBe(path.length)
        }
    }, 20000)

    it('rejects conflicting relation inputs and foreign message IDs without changing their edges', async () => {
        const first = await create(),
            second = await create()
        await expect(
            execute(
                new ChatMessageUpsertCommand({
                    id: first.id,
                    parentId: second.id,
                    parent: null
                })
            )
        ).rejects.toBeInstanceOf(BadRequestException)
        const foreignConversation = randomUUID()
        await fixture.db.getRepository(ChatMessage).update(first.id, { conversationId: foreignConversation })
        await expect(
            execute(
                new ChatMessageUpsertCommand({
                    id: first.id,
                    conversationId,
                    parentId: second.id
                })
            )
        ).rejects.toBeInstanceOf(BadRequestException)
        expect(await fixture.db.getRepository(ChatMessage).findOneByOrFail({ id: first.id })).toMatchObject({
            conversationId: foreignConversation,
            parentId: null
        })
    })

    it('seals a new reply using the full legacy parent path despite incomplete closure indexes', async () => {
        const root = await create()
        const repository = fixture.db.getRepository(ChatMessage)
        const legacy = await repository.save({
            ...scope,
            conversationId,
            parentId: root.id,
            role: 'human',
            content: 'Legacy request'
        })
        const reply = await create(legacy.id)
        const threadId = randomUUID(),
            executionId = randomUUID()
        const checkpoint = { threadId, checkpointNs: '', checkpointId: 'sealed' }
        await repository.update(reply.id, {
            createdInThreadId: threadId,
            executionId,
            status: XpertAgentExecutionStatusEnum.SUCCESS,
            outputCheckpoint: { version: 1, checkpoint, checkpoints: [checkpoint], graphRevision: 'revision' }
        })
        const path = await readMessagePath(repository, { ...scope, conversationId }, reply.id)
        expect(path.map((message) => message.id)).toEqual([root.id, legacy.id, reply.id])
        const service = new MessageCheckpointService(
            repository,
            { findOne: async () => ({ headMessageId: reply.id }) } as unknown as Repository<ChatConversationThread>,
            {} as Repository<CopilotCheckpoint>,
            { forMessages: async () => new Map() } as unknown as ConversationAgentRunsService
        )
        expect((await service.finalize(reply)).branching).toEqual({ available: true })
        expect((await repository.findOneByOrFail({ id: reply.id })).outputCheckpoint.messagePathHash).toBe(
            branchMessagePathHash(path)
        )
        expect(
            (await readMessagePath(repository, { ...scope, conversationId }, reply.id, { selectedId: legacy.id })).map(
                (message) => message.id
            )
        ).toEqual([root.id, legacy.id])
    })
})
