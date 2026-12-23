import { ThreadControlProjection } from '../chat-conversation/control-view/thread-control-projection.entity'
import { TaskControlStore, ExecutionTaskControl, TaskControlPublication } from '@xpert-ai/server-core'
import { executionControlTestEntities, seedExecutionControlScope } from '../execution-control/testing/scope.fixture'
import { groupPublicationCases } from './testing/group-publication.postgres.cases'
import { groupDisplayCases } from './testing/group-display.postgres.cases'
import { GroupResourceToolsService } from './group-resource-tools.service'
import { groupResultSchemas, groupTaskResultCases } from './group-project/testing/group-task-result.postgres.cases'
import { groupDeliveryStatusCases } from './testing/group-delivery-status.postgres.cases'
import { groupReplyStageCases } from './testing/group-reply-stage.postgres.cases'
import { groupProjectPreflightCases } from './group-project/testing/group-project-preflight.postgres.cases'
import i18next from 'i18next'
import { GroupProjectService } from './group-project/group-project.service'
import { XpertProjectService } from '../xpert-project/project.service'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { XpertProjectFeatureGuard } from '../xpert-project/guards/project-feature.guard'
import { GroupComposerService } from './group-composer.service'
import { GroupInteractionsService } from './group-interactions.service'
import { UserType, XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { DataSource, EntitySchema } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { User } from '@xpert-ai/server-core'
import { Test } from '@nestjs/testing'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../chat-conversation/conversation-thread.entity'
import { ChatMessage } from '../chat-message/chat-message.entity'
import { GroupMessageRecipient, GroupParticipant, GroupInteraction } from './group.entity'
import { GroupMessagesService } from './group-messages.service'
import { GroupAccessService } from './group-access.service'
import { GroupRuntimeService } from './group-runtime.service'
import { GroupOutboxService } from './group-outbox.service'
import { GroupToolsService } from './group-tools.service'
import { ThreadRunControlService } from '../chat-conversation/thread-run-control.service'
import { testWriter } from '../chat-conversation/testing/process-owner.fixture'
import { QueryBus } from '@nestjs/cqrs'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { Xpert } from '../xpert/xpert.entity'
import type { AgentChatDispatchPayload, HandoffMessage } from '@xpert-ai/plugin-sdk'

// A fresh, disposable PostgreSQL database is required; never point this test at a platform database.
const databaseUrl = process.env.GROUP_TEST_DATABASE_URL
const postgres = databaseUrl ? describe : describe.skip
const testSchema = `group_runtime_${randomUUID().replace(/-/g, '')}`
const base = {
    id: { type: 'uuid' as const, primary: true, generated: 'uuid' as const },
    tenantId: { type: 'uuid' as const },
    organizationId: { type: 'uuid' as const },
    createdById: { type: 'uuid' as const, nullable: true },
    createdAt: { type: 'timestamptz' as const, createDate: true },
    updatedAt: { type: 'timestamptz' as const, updateDate: true }
}
const uuid = { type: 'uuid' as const, nullable: true }
const text = { type: 'varchar' as const, nullable: true }
const json = { type: 'jsonb' as const, nullable: true }
const schemas = [
    ThreadControlProjection,
    ExecutionTaskControl,
    TaskControlPublication,
    ...executionControlTestEntities,
    ...groupResultSchemas,
    new EntitySchema({
        name: 'User',
        target: User,
        tableName: 'user',
        columns: {
            id: base.id,
            tenantId: base.tenantId,
            type: text,
            firstName: text,
            lastName: text,
            username: text,
            email: text,
            imageUrl: text
        }
    }),
    new EntitySchema({
        name: 'Xpert',
        target: Xpert,
        tableName: 'xpert',
        columns: { ...base, avatar: json }
    }),
    new EntitySchema({
        name: 'ChatConversation',
        target: ChatConversation,
        tableName: 'chat_conversation',
        columns: {
            ...base,
            threadId: text,
            title: text,
            purpose: text,
            status: text,
            error: text,
            operation: json,
            xpertId: uuid,
            projectId: uuid,
            lastMessageSequence: { type: 'int', default: 0 },
            revision: { type: 'int', default: 0 }
        }
    }),
    new EntitySchema({
        name: 'ChatMessage',
        target: ChatMessage,
        tableName: 'chat_message',
        columns: {
            ...base,
            conversationId: uuid,
            createdInThreadId: text,
            executionId: uuid,
            role: text,
            content: json,
            sequence: { type: 'int', nullable: true },
            groupCommunication: json,
            groupPublicationId: text,
            messageEnvelope: json,
            followUpStatus: text,
            followUpMode: text
        },
        indices: [
            { columns: ['conversationId', 'sequence'], unique: true },
            { columns: ['conversationId', 'groupPublicationId'], unique: true }
        ]
    }),
    new EntitySchema({
        name: 'GroupParticipant',
        target: GroupParticipant,
        tableName: 'chat_group_participant',
        columns: {
            ...base,
            groupId: uuid,
            kind: text,
            subjectId: uuid,
            name: text,
            role: { type: 'varchar', default: 'member' },
            active: { type: 'boolean', default: true },
            runtimeConversationId: uuid,
            runtimeThreadId: uuid,
            principalUserId: uuid,
            contextSequence: { type: 'int', default: 0 }
        }
    }),
    new EntitySchema({
        name: 'GroupMessageRecipient',
        target: GroupMessageRecipient,
        tableName: 'chat_message_recipient',
        columns: {
            ...base,
            groupId: uuid,
            messageId: uuid,
            participantId: uuid,
            status: { type: 'varchar', default: 'pending' },
            wake: { type: 'boolean', default: false },
            replyMessageId: uuid,
            executionId: uuid,
            inputMessageId: uuid,
            phase: text,
            control: json,
            error: text,
            attempts: { type: 'int', default: 0 },
            contextSequence: { type: 'int', default: 0 },
            nextAttemptAt: { type: 'timestamptz', default: () => 'now()' },
            startedAt: { type: 'timestamptz', nullable: true },
            leaseToken: uuid,
            leaseUntil: { type: 'timestamptz', nullable: true }
        },
        indices: [{ columns: ['messageId', 'participantId'], unique: true }]
    }),
    new EntitySchema({
        name: 'ChatConversationThread',
        target: ChatConversationThread,
        tableName: 'chat_conversation_thread',
        columns: {
            ...base,
            threadId: text,
            conversationId: uuid,
            status: text,
            runControl: json,
            error: text,
            operation: json,
            metadata: json,
            encryptedRunContext: text,
            runtimeContinuationBlockedAt: { type: 'timestamptz', nullable: true }
        }
    }),
    new EntitySchema({
        name: 'GroupInteraction',
        target: GroupInteraction,
        tableName: 'chat_group_interaction',
        columns: {
            ...base,
            groupId: uuid,
            interactionId: text,
            participantId: uuid,
            assignedUserId: uuid,
            claimedBy: uuid,
            status: { type: 'varchar', default: 'pending' },
            recipientId: uuid,
            runId: uuid,
            claimId: uuid,
            payload: json
        },
        indices: [{ columns: ['groupId', 'interactionId'], unique: true }]
    }),
    new EntitySchema({
        name: 'XpertAgentExecution',
        target: XpertAgentExecution,
        tableName: 'xpert_agent_execution',
        columns: {
            ...base,
            metadata: json,
            parentId: uuid,
            threadId: text,
            xpertId: uuid,
            agentKey: text,
            type: text,
            status: text,
            error: text
        }
    })
]

// Database locks are real; authorization, model execution and transport are controlled test doubles.
postgres('group runtime admission and recovery with PostgreSQL', () => {
    let db: DataSource
    let messages: GroupMessagesService
    let runtime: GroupRuntimeService
    let tools: GroupToolsService
    let projects: GroupProjectService
    const binding = { addXpert: jest.fn(), ensureDirectProject: jest.fn() }
    const projectAccess = {
        assertCanManage: jest.fn(async (id) => ({ project: { id, name: 'Test project' } })),
        assertCanRead: jest.fn(async (id) => ({ project: { id, name: 'Test project' } }))
    }
    let resources: GroupResourceToolsService
    let interactions: GroupInteractionsService
    let group: ChatConversation
    let a: GroupParticipant, b: GroupParticipant, c: GroupParticipant, e: GroupParticipant
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() }
    const access = { authorize: jest.fn(), assistant: jest.fn(), withRootUser: jest.fn() }
    const control = { start: jest.fn(testWriter), recoverOrphanRun: jest.fn(), finishAdmission: jest.fn() }
    beforeAll(async () => {
        await i18next.init({ lng: 'en', resources: {} })
        db = await new DataSource({
            type: 'postgres',
            url: databaseUrl,
            entities: schemas,
            schema: testSchema,
            extra: { options: `-c search_path=${testSchema},public` },
            synchronize: false
        }).initialize()
        await db.query(`CREATE SCHEMA "${testSchema}"`)
        await db.synchronize()
        const module = await Test.createTestingModule({
            providers: [
                GroupMessagesService,
                GroupProjectService,
                { provide: XpertProjectService, useValue: binding },
                { provide: XpertProjectAccessService, useValue: projectAccess },
                { provide: XpertProjectFeatureGuard, useValue: { canActivate: jest.fn() } },
                {
                    provide: GroupComposerService,
                    useValue: {
                        member: (groupId, id) => db.getRepository(GroupParticipant).findOneByOrFail({ groupId, id }),
                        validate: jest.fn(),
                        project: jest.fn()
                    }
                },
                GroupRuntimeService,
                { provide: TaskControlStore, useValue: new TaskControlStore(db) },
                { provide: DataSource, useValue: db },
                { provide: GroupAccessService, useValue: access },
                GroupToolsService,
                {
                    provide: GroupResourceToolsService,
                    useValue: { createAnalysisTools: () => [], validateAnalysisDelivery: async () => {} }
                },
                { provide: ThreadRunControlService, useValue: control },
                { provide: QueryBus, useValue: {} },
                GroupInteractionsService,
                { provide: GroupOutboxService, useValue: { flush: jest.fn() } }
            ]
        }).compile()
        projects = module.get(GroupProjectService)
        messages = module.get(GroupMessagesService)
        runtime = module.get(GroupRuntimeService)
        tools = module.get(GroupToolsService)
        interactions = module.get(GroupInteractionsService)
        resources = module.get(GroupResourceToolsService)
    })
    groupTaskResultCases(() => ({
        db,
        messages,
        runtime,
        group,
        c,
        e,
        a,
        access: access as unknown as GroupAccessService,
        control
    }))
    groupDeliveryStatusCases(() => ({
        db,
        messages,
        group,
        a,
        c,
        e,
        prepare: (receipt, queue) => runtime.prepare(job(receipt, queue))
    }))
    groupPublicationCases(() => ({ db, messages, group, a, b, c, e }))
    groupDisplayCases(() => ({
        db,
        messages,
        runtime,
        tools,
        group,
        c,
        resources,
        prepare: (receipt) => runtime.prepare(job(receipt))
    }))
    groupReplyStageCases(() => ({
        db,
        messages,
        runtime,
        tools,
        group,
        a,
        c,
        e,
        prepare: (receipt) => runtime.prepare(job(receipt))
    }))
    groupProjectPreflightCases(() => ({
        db,
        messages,
        projects,
        group,
        c,
        e,
        ensureDirectProject: binding.ensureDirectProject,
        primaryProjectType: (projectType) =>
            access.assistant.mockImplementation(async (id: string) =>
                id === group.xpertId ? { options: { workspaceScope: { mode: 'project-required', projectType } } } : {}
            ),
        requireProject: () =>
            access.assistant.mockResolvedValue({ options: { workspaceScope: { mode: 'project-required' } } })
    }))
    afterAll(async () => {
        if (db) {
            await db.query(`DROP SCHEMA "${testSchema}" CASCADE`)
            await db.destroy()
        }
    })
    beforeEach(async () => {
        await seedExecutionControlScope(db, scope)
        for (const table of [
            'chat_thread_control_projection',
            'execution_control',
            'execution_task_publication',
            'execution_task_control',
            'agent_runtime_inbox',
            'agent_invocation',
            '"user"',
            'chat_group_interaction',
            'chat_message_recipient',
            'chat_message',
            'chat_group_participant',
            'chat_conversation_thread',
            'xpert_agent_execution',
            'chat_conversation'
        ])
            await db.query(`DELETE FROM "${testSchema}".${table}`)
        jest.clearAllMocks()
        group = await db.getRepository(ChatConversation).save({
            ...scope,
            threadId: randomUUID(),
            purpose: 'group',
            title: 'D',
            revision: 0,
            lastMessageSequence: 0
        })
        const participant = async (kind: 'user' | 'assistant', name: string) => {
            const member = await db.getRepository(GroupParticipant).save({
                ...scope,
                groupId: group.id,
                kind,
                subjectId: randomUUID(),
                name,
                runtimeThreadId: kind === 'assistant' ? randomUUID() : undefined,
                runtimeConversationId: kind === 'assistant' ? randomUUID() : undefined,
                principalUserId: kind === 'assistant' ? randomUUID() : undefined
            })
            if (kind === 'user')
                await db
                    .getRepository(User)
                    .save({ id: member.subjectId, tenantId: scope.tenantId, type: UserType.USER })
            if (kind === 'assistant') {
                await db.getRepository(ChatConversation).save({
                    ...scope,
                    id: member.runtimeConversationId,
                    threadId: member.runtimeThreadId,
                    purpose: 'group_assistant_runtime',
                    xpertId: member.subjectId,
                    status: 'idle'
                })
                await db.getRepository(ChatConversationThread).save({
                    ...scope,
                    threadId: member.runtimeThreadId,
                    conversationId: member.runtimeConversationId,
                    status: 'idle'
                })
            }
            return member
        }
        a = await participant('user', 'A')
        a.role = 'owner'
        await db.getRepository(GroupParticipant).save(a)
        b = await participant('user', 'B')
        c = await participant('assistant', 'C')
        e = await participant('assistant', 'E')
        group.xpertId = c.subjectId
        await db.getRepository(ChatConversation).save(group)
        access.authorize.mockResolvedValue({ group, actor: a, scope })
        access.assistant.mockResolvedValue({})
        access.withRootUser.mockImplementation((_group, _userId, task) => task())
    })
    const request = (recipientIds: string[], text = 'hello') => ({
        intent: 'request' as const,
        recipientIds,
        text,
        clientMessageId: randomUUID()
    })
    const job = (receipt: GroupMessageRecipient, queue = 'handoff'): HandoffMessage<AgentChatDispatchPayload> => ({
        id: receipt.id,
        type: 'agent.chat_dispatch.v1',
        version: 1,
        tenantId: scope.tenantId,
        sessionKey: receipt.participantId,
        businessKey: group.id,
        attempt: 1,
        maxAttempts: 5,
        enqueuedAt: Date.now(),
        traceId: receipt.messageId,
        payload: {
            request: { action: 'send', message: { input: {} } },
            options: { groupDeliveryId: receipt.id },
            callback: { messageType: 'noop' }
        },
        headers: { organizationId: scope.organizationId, handoffQueue: queue }
    })
    it('binds selected runtimes to one Project and serializes competing Project choices', async () => {
        const choices = [randomUUID(), randomUUID()]
        const results = await Promise.allSettled(
            choices.map((projectId) =>
                projects.set(group.id, { project: { mode: 'existing', projectId }, participantIds: [c.id, e.id] })
            )
        )
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
        const stored = await db.getRepository(ChatConversation).findOneByOrFail({ id: group.id })
        for (const member of [c, e])
            expect(
                (await db.getRepository(ChatConversation).findOneByOrFail({ id: member.runtimeConversationId }))
                    .projectId
            ).toBe(stored.projectId)
        expect(binding.addXpert).toHaveBeenCalledTimes(2)
    })
    it('preserves existing participants when an update omits them and returns the complete stored selection', async () => {
        const projectId = randomUUID()
        await projects.set(group.id, { project: { mode: 'existing', projectId }, participantIds: [c.id, e.id] })
        const saved = await projects.set(group.id, { project: { mode: 'existing', projectId }, participantIds: [c.id] })
        expect(saved.participantIds.sort()).toEqual([c.id, e.id].sort())
        Object.assign(group, await db.getRepository(ChatConversation).findOneByOrFail({ id: group.id }))
        const read = await projects.get(group.id)
        expect(read.participantIds.sort()).toEqual(saved.participantIds)
    })
    it('rejects missing primary, foreign members and a started runtime without changing Project bindings', async () => {
        const projectId = randomUUID()
        for (const participantIds of [[e.id], [c.id, randomUUID()]])
            await expect(
                projects.set(group.id, { project: { mode: 'existing', projectId }, participantIds })
            ).rejects.toMatchObject({ status: 403 })
        await db
            .getRepository(ChatMessage)
            .save({ ...scope, conversationId: e.runtimeConversationId, role: 'human', content: 'already started' })
        await expect(
            projects.set(group.id, { project: { mode: 'existing', projectId }, participantIds: [c.id, e.id] })
        ).rejects.toMatchObject({ status: 409 })
        expect(binding.addXpert).not.toHaveBeenCalled()
        expect((await db.getRepository(ChatConversation).findOneByOrFail({ id: group.id })).projectId).toBeNull()
    })
    it('rechecks owner membership under the group lock before binding Assistants', async () => {
        await db.getRepository(GroupParticipant).update({ id: a.id }, { role: 'member' })
        await expect(
            projects.set(group.id, {
                project: { mode: 'existing', projectId: randomUUID() },
                participantIds: [c.id, e.id]
            })
        ).rejects.toMatchObject({ status: 403 })
        expect(binding.addXpert).not.toHaveBeenCalled()
    })
    it('queues formal tasks behind a busy member and starts each task in a separate execution', async () => {
        group.projectId = randomUUID()
        await db.getRepository(ChatConversation).save(group)
        await db.getRepository(ChatConversation).update({ id: e.runtimeConversationId }, { projectId: group.projectId })
        const root = await messages.send(group.id, request([c.id]))
        const task = () => ({
            invocationId: randomUUID(),
            projectId: group.projectId,
            projectTaskId: randomUUID(),
            taskExecutionId: randomUUID()
        })
        const first = await messages.publish(group, c, request([e.id]), root.communication, 'task-1', false, root.id, {
            projectTask: task()
        })
        const firstReceipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: first.id })
        const initial = await runtime.prepare(job(firstReceipt))
        expect(initial.request.action).toBe('send')
        const second = await messages.publish(group, c, request([e.id]), root.communication, 'task-2', false, root.id, {
            projectTask: task()
        })
        const receipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: second.id })
        expect(await runtime.prepare(job(receipt, 'realtime'))).toBeNull()
        expect((await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })).status).toBe(
            'pending'
        )
        await db
            .getRepository(ChatConversationThread)
            .update({ threadId: e.runtimeThreadId }, { status: 'idle', runControl: null })
        const next = await runtime.prepare(job(receipt))
        expect(next.request.action).toBe('send')
        expect(next.options.execution.id).not.toBe(initial.options.execution.id)
    })
    it('wakes the coordinator once through the durable result notification, not the worker reply', async () => {
        const root = await messages.send(group.id, request([c.id]))
        const projectTask = {
            invocationId: randomUUID(),
            projectId: randomUUID(),
            projectTaskId: randomUUID(),
            taskExecutionId: randomUUID()
        }
        const delegated = await messages.publish(
            group,
            c,
            request([e.id]),
            root.communication,
            'formal-task',
            false,
            root.id,
            { projectTask }
        )
        const reply = await messages.publish(group, e, {
            intent: 'reply',
            replyToMessageId: delegated.id,
            text: '42',
            clientMessageId: randomUUID()
        })
        const replied = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: reply.id })
        expect(replied).toMatchObject({ wake: false, status: 'consumed' })
        const input = {
            intent: 'message' as const,
            recipientIds: [c.id],
            text: 'Awaiting acceptance: 42',
            clientMessageId: projectTask.invocationId
        }
        const host = {
            runtimeResult: {
                ...projectTask,
                consumerExecutionId: randomUUID(),
                revision: 4,
                specificationDigest: `sha256:${'a'.repeat(64)}`
            }
        }
        const result = await messages.publish(
            group,
            e,
            input,
            delegated.communication,
            'formal-result',
            false,
            delegated.id,
            host
        )
        const duplicate = await messages.publish(
            group,
            e,
            input,
            delegated.communication,
            'formal-result',
            false,
            delegated.id,
            host
        )
        expect(result.id).toBe(duplicate.id)
        expect(await db.getRepository(GroupMessageRecipient).findBy({ messageId: result.id })).toEqual([
            expect.objectContaining({ wake: true, status: 'pending', participantId: c.id })
        ])
        await expect(
            messages.publish(group, e, input, delegated.communication, 'formal-result', false, delegated.id, {
                runtimeResult: { ...host.runtimeResult, invocationId: randomUUID() }
            })
        ).rejects.toMatchObject({ status: 409 })
    })
    it('persists Composer choices, includes them in idempotency, and forwards them into the existing runtime', async () => {
        const projectId = randomUUID()
        const composer = {
            participantId: c.id,
            projectId,
            files: [{ filePath: 'notes.md', workspacePath: 'notes.md', purpose: 'workspace' as const }],
            runtimeResources: { revision: 0, resources: [] }
        }
        const input = { ...request([c.id]), composer }
        const published = await messages.send(group.id, input)
        expect(published.communication.composer).toEqual(composer)
        expect((await messages.send(group.id, input)).id).toBe(published.id)
        await expect(
            messages.send(group.id, { ...input, composer: { ...composer, projectId: randomUUID() } })
        ).rejects.toMatchObject({ status: 409 })
        const receipt = await db
            .getRepository(GroupMessageRecipient)
            .findOneByOrFail({ messageId: published.id, participantId: c.id })
        const payload = await runtime.prepare(job(receipt))
        expect(payload.request).toMatchObject({
            action: 'send',
            projectId,
            message: { input: { files: composer.files, runtimeResources: composer.runtimeResources } }
        })
        const another = await messages.send(group.id, {
            ...request([c.id]),
            composer: { ...composer, projectId: randomUUID() }
        })
        const next = await db
            .getRepository(GroupMessageRecipient)
            .findOneByOrFail({ messageId: another.id, participantId: c.id })
        expect(await runtime.prepare(job(next, 'realtime'))).toBeNull()
        expect((await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: next.id })).error).toBe(
            'composer_project_changed'
        )
    })
    it('admits one root writer and independently admits E; additional C input becomes steer', async () => {
        const first = await messages.send(group.id, request([c.id, e.id]))
        const receipts = await db.getRepository(GroupMessageRecipient).findBy({ messageId: first.id })
        const cr = receipts.find((receipt) => receipt.participantId === c.id)
        const prepared = await Promise.all([runtime.prepare(job(cr)), runtime.prepare(job(cr))])
        expect(prepared.filter(Boolean)).toHaveLength(1)
        expect(
            (await runtime.prepare(job(receipts.find((receipt) => receipt.participantId === e.id)))).request.action
        ).toBe('send')
        const second = await messages.publish(group, b, request([c.id], 'Budget 50'))
        const steer = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: second.id })
        expect(await runtime.prepare(job(steer))).toBeNull()
        const steered = await runtime.prepare(job(steer, 'realtime'))
        expect(steered.request.action).toBe('follow_up')
        expect(steered.request).toMatchObject({
            mode: 'steer',
            message: { input: { input: expect.stringContaining(`"senderId":"${b.id}"`) } }
        })
        const execution = await db.getRepository(XpertAgentExecution).findOneByOrFail({ threadId: c.runtimeThreadId })
        expect(execution.createdById).toBe(a.subjectId)
        expect(await db.getRepository(XpertAgentExecution).countBy({ threadId: c.runtimeThreadId })).toBe(1)
    })
    it('attributes each new run to its human input while keeping the first question as conversation creator', async () => {
        // A invited the Assistant; B is the first person to ask it a question.
        await db.getRepository(ChatConversation).update({ id: c.runtimeConversationId }, { createdById: a.subjectId })
        for (const author of [b, a]) {
            const source = await messages.publish(group, author, request([c.id]))
            const receipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: source.id })
            await runtime.prepare(job(receipt))
            const claimed = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })
            const execution = await db.getRepository(XpertAgentExecution).findOneByOrFail({ id: claimed.executionId })
            expect(execution.createdById).toBe(author.subjectId)
            expect(
                (await db.getRepository(ChatConversation).findOneByOrFail({ id: c.runtimeConversationId })).createdById
            ).toBe(b.subjectId)
            expect(
                (await db.getRepository(ChatConversationThread).findOneByOrFail({ threadId: c.runtimeThreadId }))
                    .createdById
            ).toBe(b.subjectId)
            await db
                .getRepository(ChatConversationThread)
                .update({ threadId: c.runtimeThreadId }, { status: 'idle', runControl: null })
        }
    })
    it('does not restart an old request after a stop, but permits a fresh human request', async () => {
        const old = await messages.send(group.id, request([c.id]))
        const barrier = new Date(Date.now() + 50)
        await db
            .getRepository(ChatConversationThread)
            .update({ threadId: c.runtimeThreadId }, { status: 'interrupted', runtimeContinuationBlockedAt: barrier })
        const oldReceipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: old.id })
        expect(await runtime.prepare(job(oldReceipt))).toBeNull()
        expect((await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: oldReceipt.id })).status).toBe(
            'blocked'
        )
        const fresh = await messages.send(group.id, request([c.id]))
        await db.getRepository(ChatMessage).update({ id: fresh.id }, { createdAt: new Date(barrier.getTime() + 50) })
        expect(
            (
                await runtime.prepare(
                    job(await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: fresh.id }))
                )
            ).request.action
        ).toBe('send')
    })
    it('rechecks Assistant access on a human reply and rejects removed root authors at admission', async () => {
        const human = await messages.send(group.id, request([c.id]))
        const question = await messages.publish(group, c, request([b.id]), human.communication)
        access.assistant.mockRejectedValueOnce(new Error('access revoked'))
        await expect(
            messages.publish(group, b, {
                intent: 'reply',
                replyToMessageId: question.id,
                text: 'yes',
                clientMessageId: randomUUID()
            })
        ).rejects.toThrow('access revoked')
        await db.getRepository(GroupParticipant).update({ id: a.id }, { active: false })
        const row = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: human.id })
        expect(await runtime.prepare(job(row))).toBeNull()
        expect(control.start).not.toHaveBeenCalled()
    })
    it('does not settle the active producer on a failure from an unowned delivery', async () => {
        const human = await messages.send(group.id, request([c.id]))
        const receipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: human.id })
        const prepared = await runtime.prepare(job(receipt))
        await runtime.finish(receipt.id, true, true)
        expect(control.finishAdmission).not.toHaveBeenCalled()
        const execution = await db
            .getRepository(XpertAgentExecution)
            .findOneByOrFail({ id: prepared.options.execution.id })
        expect(execution.status).toBe(XpertAgentExecutionStatusEnum.RUNNING)
    })
    it('fails closed after a worker disappears between reservation and lease creation', async () => {
        const human = await messages.send(group.id, request([c.id]))
        const receipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: human.id })
        await runtime.prepare(job(receipt))
        await db
            .getRepository(GroupMessageRecipient)
            .update({ id: receipt.id }, { startedAt: new Date(Date.now() - 180000) })
        await runtime.finish(receipt.id)
        const finished = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })
        expect(finished.status).toBe('blocked')
        expect(await runtime.prepare(job(finished))).toBeNull()
        expect(control.start).toHaveBeenCalledTimes(1)
    })
    it.each([false, true])(
        'exposes provider failures durably without replaying execution (legacy=%s)',
        async (legacy) => {
            const human = await messages.send(group.id, request([c.id]))
            const receipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: human.id })
            const prepared = await runtime.prepare(job(receipt))
            const error = '403 The request failed because your account has an overdue balance.'
            await db.getRepository(XpertAgentExecution).update(
                { id: prepared.options.execution.id },
                {
                    status: XpertAgentExecutionStatusEnum.ERROR,
                    error: `${error}\n    at privateStack (/server/file.ts:1)`
                }
            )
            await db
                .getRepository(ChatConversationThread)
                .update({ threadId: c.runtimeThreadId }, { status: 'error', runControl: null })
            await runtime.finish(receipt.id, true, true)
            const finished = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })
            expect(finished).toMatchObject({ status: 'failed', phase: 'finalized', error: 'execution_failed' })
            if (legacy) {
                await db
                    .getRepository(GroupMessageRecipient)
                    .update({ id: receipt.id }, { status: 'blocked', error: 'execution_not_completed' })
            }
            const snapshot = await messages.snapshot(group.id)
            expect(snapshot.messages).toHaveLength(1)
            expect(snapshot.messages[0].deliveries).toEqual([{ participantId: c.id, status: 'failed', error }])
            // Reading legacy failures does not rewrite business state or silently resend tools.
            const persisted = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })
            expect(persisted.status).toBe(legacy ? 'blocked' : 'failed')
            expect(await runtime.prepare(job(persisted))).toBeNull()
            await runtime.finish(receipt.id, true, true)
            expect(control.start).toHaveBeenCalledTimes(1)
            expect(await db.getRepository(XpertAgentExecution).count()).toBe(1)
        }
    )
    it('keeps A request open while C waits for E, then correlates the final C answer to A', async () => {
        const human = await messages.send(group.id, request([c.id]))
        const initialReceipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: human.id })
        const initial = await runtime.prepare(job(initialReceipt))
        const question = await messages.publish(
            group,
            c,
            request([e.id], 'Please research'),
            human.communication,
            undefined,
            false,
            human.id
        )
        const finishRun = async (executionId: string, text: string, receiptId: string) => {
            await db
                .getRepository(ChatMessage)
                .save({ ...scope, conversationId: c.runtimeConversationId, executionId, role: 'ai', content: text })
            await db
                .getRepository(XpertAgentExecution)
                .update({ id: executionId }, { status: XpertAgentExecutionStatusEnum.SUCCESS })
            await db
                .getRepository(ChatConversationThread)
                .update({ threadId: c.runtimeThreadId }, { status: 'idle', runControl: null })
            await runtime.finish(receiptId)
        }
        await finishRun(initial.options.execution.id, 'Waiting for E', initialReceipt.id)
        expect(
            (await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: initialReceipt.id })).replyMessageId
        ).toBeNull()
        const answer = await messages.publish(group, e, {
            intent: 'reply',
            replyToMessageId: question.id,
            text: 'Research done',
            clientMessageId: randomUUID()
        })
        const continuationReceipt = await db
            .getRepository(GroupMessageRecipient)
            .findOneByOrFail({ messageId: answer.id })
        const continuation = await runtime.prepare(job(continuationReceipt))
        await finishRun(continuation.options.execution.id, 'Final answer for A', continuationReceipt.id)
        const original = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: initialReceipt.id })
        const final = await db.getRepository(ChatMessage).findOneByOrFail({ id: original.replyMessageId })
        expect(final.content).toBe('Final answer for A')
        expect(final.groupCommunication).toMatchObject({
            intent: 'reply',
            senderId: c.id,
            recipientIds: [a.id],
            replyToMessageId: human.id
        })
    })
    it('keeps the originating human on Assistant requests and replies, and the actual human on a human reply', async () => {
        const human = await messages.publish(group, a, request([c.id]))
        const question = await messages.publish(group, c, request([e.id, b.id]), human.communication)
        const delivery = await db
            .getRepository(GroupMessageRecipient)
            .findOneByOrFail({ messageId: question.id, participantId: e.id })
        await runtime.prepare(job(delivery))
        expect(
            (await db.getRepository(XpertAgentExecution).findOneByOrFail({ threadId: e.runtimeThreadId })).createdById
        ).toBe(a.subjectId)
        for (const [author, expectedUserId] of [
            [e, a.subjectId],
            [b, b.subjectId]
        ] as const) {
            const reply = await messages.publish(group, author, {
                intent: 'reply',
                replyToMessageId: question.id,
                text: 'yes',
                clientMessageId: randomUUID()
            })
            expect(reply.communication.rootUserId).toBe(a.subjectId)
            const receipt = await db
                .getRepository(GroupMessageRecipient)
                .findOneByOrFail({ messageId: reply.id, participantId: c.id })
            await runtime.prepare(job(receipt))
            const claimed = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })
            expect(
                (await db.getRepository(XpertAgentExecution).findOneByOrFail({ id: claimed.executionId })).createdById
            ).toBe(expectedUserId)
            await db
                .getRepository(ChatConversationThread)
                .update({ threadId: c.runtimeThreadId }, { status: 'idle', runControl: null })
        }
    })
    it('allows one assigned browser to claim an interaction and rejects other users and duplicate tabs', async () => {
        const human = await messages.send(group.id, request([c.id]))
        const receipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: human.id })
        const runId = randomUUID()
        await db
            .getRepository(GroupMessageRecipient)
            .update({ id: receipt.id }, { status: 'blocked', executionId: runId })
        await db
            .getRepository(ChatConversationThread)
            .update({ threadId: c.runtimeThreadId }, { status: 'interrupted', operation: { tasks: [] } })
        const interaction = await db.getRepository(GroupInteraction).save({
            ...scope,
            groupId: group.id,
            interactionId: runId,
            participantId: c.id,
            assignedUserId: a.subjectId,
            runId,
            recipientId: receipt.id,
            payload: [
                {
                    kind: 'client_tool',
                    request: { clientToolCalls: [{ id: 'tool-1', name: 'browser_test', args: {} }] }
                }
            ]
        })
        access.authorize.mockResolvedValueOnce({ group, actor: b, scope })
        await expect(interactions.claim(group.id, interaction.id, randomUUID())).rejects.toMatchObject({ status: 403 })
        const ids = [randomUUID(), randomUUID()]
        const claims = await Promise.allSettled(ids.map((id) => interactions.claim(group.id, interaction.id, id)))
        expect(claims.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
        const winner = claims.findIndex((r) => r.status === 'fulfilled')
        const response = {
            claimId: ids[winner],
            toolMessages: [{ tool_call_id: 'tool-1', name: 'browser_test', content: 'ok' }]
        }
        await expect(
            interactions.respond(group.id, interaction.id, {
                ...response,
                toolMessages: [{ tool_call_id: 'spoof', content: 'ok' }]
            })
        ).rejects.toMatchObject({ status: 400 })
        await Promise.all([
            interactions.respond(group.id, interaction.id, response),
            interactions.respond(group.id, interaction.id, response)
        ])
        const accepted = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })
        expect(accepted.status).toBe('pending')
        expect(accepted.control.actorId).toBe(a.subjectId)
        expect(await db.getRepository(GroupMessageRecipient).countBy({ id: receipt.id })).toBe(1)
    })
    it('rejects queue jobs without complete receipt scope before admission', async () => {
        const sent = await messages.send(group.id, request([c.id]))
        const receipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: sent.id })
        for (const invalid of [
            { ...job(receipt), headers: { handoffQueue: 'handoff' } },
            { ...job(receipt), tenantId: '' },
            { ...job(receipt), payload: { ...job(receipt).payload, options: {} } }
        ])
            expect(await runtime.prepare(invalid)).toBeNull()
        expect(await db.getRepository(XpertAgentExecution).count()).toBe(0)
        expect((await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })).status).toBe(
            'pending'
        )
    })
    it('blocks new delivery to a paused runtime without creating an execution', async () => {
        const sent = await messages.send(group.id, request([c.id]))
        const receipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: sent.id })
        await db.getRepository(ChatConversationThread).update({ threadId: c.runtimeThreadId }, { status: 'paused' })
        expect(await runtime.prepare(job(receipt))).toBeNull()
        expect((await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })).error).toBe(
            'runtime_blocked'
        )
        expect(await db.getRepository(XpertAgentExecution).count()).toBe(0)
    })
    it.each(['consumed', 'unconsumed', 'failed'] as const)(
        'reconciles a %s steer without replaying the active run',
        async (state) => {
            const first = await messages.send(group.id, request([c.id]))
            const firstReceipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: first.id })
            const active = await runtime.prepare(job(firstReceipt))
            const followUp = await messages.publish(group, b, request([c.id], 'Follow-up'))
            const receipt = await db.getRepository(GroupMessageRecipient).findOneByOrFail({ messageId: followUp.id })
            await runtime.prepare(job(receipt, 'realtime'))
            if (state === 'consumed') {
                await db.getRepository(ChatMessage).save({
                    ...scope,
                    conversationId: c.runtimeConversationId,
                    role: 'human',
                    content: 'Follow-up',
                    followUpStatus: 'consumed',
                    messageEnvelope: {
                        version: 1,
                        source: { type: 'user', userId: b.subjectId },
                        presentation: 'runtime',
                        correlation: { messageId: receipt.id }
                    }
                })
            } else if (state === 'unconsumed') {
                await db
                    .getRepository(ChatConversationThread)
                    .update({ threadId: c.runtimeThreadId }, { status: 'idle', runControl: null })
            }
            await runtime.finish(receipt.id, state === 'failed', true)
            expect((await db.getRepository(GroupMessageRecipient).findOneByOrFail({ id: receipt.id })).status).toBe(
                state === 'consumed' ? 'consumed' : 'pending'
            )
            expect(await db.getRepository(XpertAgentExecution).count()).toBe(1)
            expect(
                (await db.getRepository(XpertAgentExecution).findOneByOrFail({ id: active.options.execution.id }))
                    .createdById
            ).toBe(a.subjectId)
        }
    )
})
