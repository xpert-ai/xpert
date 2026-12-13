import { randomUUID } from 'node:crypto'
import { NotFoundException } from '@nestjs/common'
import { CqrsModule, QueryBus } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { DataSource, EntitySchema } from 'typeorm'
import { projectReadScope } from '../../authorization/project.policy'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { projectConversationList, projectTranscript } from './project-conversations'

jest.mock('../../authorization/project.policy', () => ({ projectReadScope: jest.fn() }))

// Real PostgreSQL joins, ancestry traversal and projection, with an isolated request grant.
const url = process.env.XPERT_EXECUTION_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const uuid = { type: 'uuid' as const }
const text = { type: 'varchar' as const }
const date = { type: 'timestamptz' as const, nullable: true }
const base = {
    id: { ...uuid, primary: true },
    tenantId: uuid,
    organizationId: uuid,
    deletedAt: { ...date, deleteDate: true }
}
const entities = [
    new EntitySchema({
        name: 'ParentProject',
        columns: { ...base, ownerId: uuid, status: text, isPublic: { type: 'boolean' } }
    }),
    new EntitySchema<ChatConversation>({
        name: 'ChatConversation',
        target: ChatConversation,
        columns: {
            ...base,
            projectId: { ...uuid, nullable: true },
            threadId: text,
            title: text,
            purpose: text,
            createdById: uuid,
            status: text,
            updatedAt: date,
            options: { type: 'jsonb' }
        },
        relations: { project: { type: 'many-to-one', target: 'ParentProject', joinColumn: { name: 'projectId' } } }
    }),
    new EntitySchema<ChatConversationThread>({
        name: 'ChatConversationThread',
        target: ChatConversationThread,
        columns: { ...base, threadId: text, conversationId: uuid, headMessageId: uuid }
    }),
    new EntitySchema<ChatMessage>({
        name: 'ChatMessage',
        target: ChatMessage,
        tableName: 'chat_message',
        columns: {
            ...base,
            conversationId: uuid,
            parentId: { ...uuid, nullable: true },
            role: text,
            status: text,
            content: { type: 'jsonb' },
            messageEnvelope: { type: 'jsonb', nullable: true },
            followUpStatus: { ...text, nullable: true },
            createdAt: date
        }
    })
]

integration('Project conversation projection', () => {
    const schema = 'project_chats_' + randomUUID().replace(/-/g, '')
    const org = { tenantId: randomUUID(), organizationId: randomUUID() }
    const projectId = randomUUID(),
        other = randomUUID()
    const scope = { ...org, projectId }
    let app: TestingModule
    let db: DataSource
    beforeAll(async () => {
        if (!url || !new URL(url).pathname.startsWith('/xpert_execution_test_'))
            throw Error('Dedicated test database required')
        app = await Test.createTestingModule({ imports: [CqrsModule.forRoot()] }).compile()
        db = await new DataSource({
            type: 'postgres',
            url,
            schema,
            entities,
            extra: { options: '-c search_path=' + schema + ',public' }
        }).initialize()
        await db.query(`CREATE SCHEMA "${schema}"`)
        await db.synchronize()
        jest.mocked(projectReadScope).mockReturnValue(scope)
        for (const id of [projectId, other])
            await db.manager.insert('ParentProject', {
                ...org,
                id,
                ownerId: randomUUID(),
                status: 'active',
                isPublic: true
            })
    })
    afterAll(async () => {
        await app?.close()
        if (!db?.isInitialized) return
        try {
            await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
        } finally {
            await db.destroy()
        }
    })
    async function addChat(change = {}) {
        const id = randomUUID()
        await db.manager.insert(ChatConversation, {
            ...scope,
            id,
            threadId: randomUUID(),
            title: 'Review private@example.com',
            status: 'idle',
            createdById: randomUUID(),
            options: {},
            purpose: 'private',
            ...change
        })
        return id
    }
    const list = () => projectConversationList(db.manager, app.get(QueryBus), projectId)
    const read = (id: string) => projectTranscript(db.manager, projectId, id)
    it('uses live project membership of the chat and only visible messages on the working thread', async () => {
        const threadId = randomUUID()
        const conversationId = await addChat({ threadId })
        const hidden = await Promise.all([
            addChat({ projectId: other }),
            addChat({ projectId: null }),
            addChat({ organizationId: randomUUID() }),
            addChat({ tenantId: randomUUID() }),
            addChat({ purpose: 'group' }),
            addChat({ purpose: 'group_assistant_runtime' }),
            addChat({ deletedAt: new Date() })
        ])
        expect(await list()).toEqual({
            total: 1,
            items: [
                {
                    id: conversationId,
                    title: 'Review [REDACTED]',
                    status: 'idle',
                    updatedAt: null
                }
            ]
        })
        for (const id of hidden) await expect(read(id)).rejects.toThrow(NotFoundException)
        expect((await read(conversationId)).messages).toEqual([])
        let parentId: string | undefined
        async function append(role: string, content: unknown, change = {}) {
            const id = randomUUID()
            await db.manager.insert('ChatMessage', {
                ...org,
                conversationId,
                id,
                parentId,
                role,
                content,
                status: 'success',
                ...change
            })
            parentId = id
            return id
        }
        await append('system', 'private instructions')
        await append('human', 'Hello Bearer secret')
        await append('human', 'queued', { followUpStatus: 'pending' })
        await append('ai', 'runtime', { messageEnvelope: { version: 1, presentation: 'runtime' } })
        await append('ai', 'draft', { status: 'answering' })
        const headMessageId = await append('ai', [
            { type: 'text', text: 'Done, contact reviewer@example.test' },
            { type: 'image_url', url: 'private' }
        ])
        await append('ai', 'other branch')
        await db.manager.insert(ChatConversationThread, {
            ...org,
            id: randomUUID(),
            threadId,
            conversationId,
            headMessageId
        })
        expect(await read(conversationId)).toEqual({
            title: 'Review [REDACTED]',
            messages: [
                { role: 'human', text: 'Hello Bearer [REDACTED]' },
                { role: 'ai', text: 'Done, contact [REDACTED]' }
            ]
        })
        const latest = await addChat()
        expect((await list()).items.map((row) => row.id)).toEqual(expect.arrayContaining([conversationId, latest]))
        await db.manager.update(ChatConversation, latest, { projectId: other })
        await expect(read(latest)).rejects.toThrow(NotFoundException)
        await db.manager.update('ParentProject', projectId, { isPublic: false })
        expect((await list()).items).toEqual([])
        await expect(read(conversationId)).rejects.toThrow(NotFoundException)
    })
})
