// Disposable PostgreSQL verifies the actual ownership joins and row locking.
// Conversation/execution tables use minimal schemas; governance entities are real.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { DataSource, EntitySchema } from 'typeorm'
import { ToolMessage } from '@langchain/core/messages'
import { SKILL_EVOLUTION_TARGET, XpertAgentExecutionStatusEnum, type SkillVerificationInput } from '@xpert-ai/contracts'
import { governanceDataSource } from './skill-governance.test-fixture'
import { SkillImprovementRequest } from './skill-governance.entities'
import { SkillRequestService } from './skill-request.service'
import { SkillImprovementService } from './skill-improvement.service'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { ListProjectSkillsCommand, ReadManagedExecutionSkillsCommand } from '../../xpert-project/commands/index'
import { AdoptSkillVersionCommand } from './commands/index'

const uuid = { type: 'uuid' as const },
    text = { type: 'varchar' as const }
const runSchema = new EntitySchema<XpertAgentExecution>({
    name: 'XpertAgentExecution',
    target: XpertAgentExecution,
    tableName: 'test_execution',
    columns: {
        id: { ...uuid, primary: true },
        tenantId: uuid,
        organizationId: uuid,
        createdById: uuid,
        threadId: text,
        createdAt: { type: 'timestamptz' },
        status: text,
        messages: { type: 'jsonb', nullable: true }
    }
})
const conversationSchema = new EntitySchema<ChatConversation>({
    name: 'ChatConversation',
    target: ChatConversation,
    tableName: 'test_conversation',
    columns: {
        id: { ...uuid, primary: true },
        tenantId: uuid,
        organizationId: uuid,
        createdById: uuid,
        projectId: uuid,
        threadId: text
    }
})
const threadSchema = new EntitySchema<ChatConversationThread>({
    name: 'ChatConversationThread',
    target: ChatConversationThread,
    tableName: 'test_thread',
    columns: {
        id: { ...uuid, primary: true },
        tenantId: uuid,
        organizationId: uuid,
        conversationId: uuid,
        threadId: text
    }
})
const describeDatabase = process.env.RUN_SKILL_GOVERNANCE_DATABASE_TESTS === '1' ? describe : describe.skip
describeDatabase('skill request ownership and concurrent verification in PostgreSQL', () => {
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() },
        userId = randomUUID(),
        otherId = randomUUID()
    const projectId = randomUUID(),
        skillId = randomUUID(),
        executionId = randomUUID(),
        conversationId = randomUUID()
    const password = randomUUID(),
        container = `skill-request-test-${randomUUID()}`
    let db: DataSource,
        started = false,
        service: SkillRequestService,
        row: SkillImprovementRequest
    const adopt = jest.fn()
    const docker = (...args: string[]) =>
        execFileSync('docker', args, {
            encoding: 'utf8',
            stdio: ['pipe', 'pipe', 'pipe'],
            env: { ...process.env, POSTGRES_PASSWORD: password }
        }).trim()
    const input = (): SkillVerificationInput => ({
        expectedRevision: 3,
        executionId,
        versionId: 'v2',
        verdict: 'confirmed',
        summary: 'Fixed'
    })
    beforeAll(async () => {
        docker(
            'run',
            '--rm',
            '-d',
            '--name',
            container,
            '-p',
            '127.0.0.1::5432',
            '-e',
            'POSTGRES_PASSWORD',
            '--tmpfs',
            '/var/lib/postgresql/data',
            'pgvector/pgvector:pg15'
        )
        started = true
        db = governanceDataSource(
            {
                host: '127.0.0.1',
                port: Number(docker('port', container, '5432/tcp').split(':').at(-1)),
                username: 'postgres',
                password
            },
            [runSchema, conversationSchema, threadSchema]
        )
        for (let attempt = 0; attempt < 60; attempt++) {
            try {
                await db.initialize()
                break
            } catch {
                await new Promise((resolve) => setTimeout(resolve, 200))
            }
        }
        expect(db.isInitialized).toBe(true)
        await db.synchronize()
        await db.query('INSERT INTO tenant(id) VALUES ($1)', [scope.tenantId])
        await db.query('INSERT INTO organization(id) VALUES ($1)', [scope.organizationId])
        await db.query('INSERT INTO "user"(id) VALUES ($1), ($2)', [userId, otherId])
    }, 60000)
    afterAll(async () => {
        if (db?.isInitialized) await db.destroy()
        if (started) docker('stop', container)
    }, 30000)
    beforeEach(async () => {
        jest.clearAllMocks()
        for (const entity of [SkillImprovementRequest, XpertAgentExecution, ChatConversation, ChatConversationThread])
            await db.getRepository(entity).clear()
        row = await db.getRepository(SkillImprovementRequest).save({
            ...scope,
            projectId,
            skillId,
            submittedById: userId,
            requestKey: randomUUID(),
            revision: 3,
            feedback: {
                projectId,
                skillId,
                executionId: randomUUID(),
                versionId: 'v1',
                requestKey: randomUUID(),
                summary: 'Fix conversion',
                expected: 'cm',
                actual: 'm',
                share: 'summary_and_execution_reference'
            },
            triage: null,
            changeId: 'EVO-1',
            adoptionChoice: 'adopt',
            adoptedVersionId: 'v2',
            adoptedAt: new Date(Date.now() - 2000),
            verification: null,
            verificationExecutionId: null,
            deliveryAttempts: [],
            deliveryHistory: []
        })
        const message = new ToolMessage({
            name: 'read_skill_file',
            tool_call_id: 'read-1',
            content: 'Instructions',
            artifact: {
                type: 'xpert_skill_usage',
                usage: {
                    skillId,
                    name: 'Units',
                    version: 'v2',
                    executionId,
                    source: { type: 'project', id: projectId },
                    activation: 'read',
                    toolCallId: 'read-1',
                    loadedAt: new Date().toISOString()
                }
            }
        }).toDict()
        await db
            .getRepository(ChatConversation)
            .save({ ...scope, id: conversationId, projectId, createdById: userId, threadId: 'root' })
        await db.getRepository(XpertAgentExecution).save({
            ...scope,
            id: executionId,
            createdById: userId,
            threadId: 'root',
            createdAt: new Date(),
            status: XpertAgentExecutionStatusEnum.SUCCESS,
            messages: [message]
        })
        const governance = { identity: () => ({ ...scope, userId }), scope: () => scope }
        const projects = {
            assertCanRead: async () => ({ role: 'editor', project: { id: projectId, status: 'active' } }),
            assertCanUse: async () => ({})
        }
        const commands = {
            execute: (
                command: ListProjectSkillsCommand | ReadManagedExecutionSkillsCommand | AdoptSkillVersionCommand
            ) => {
                if (command instanceof AdoptSkillVersionCommand) return adopt(command)
                if (command instanceof ReadManagedExecutionSkillsCommand)
                    return [{ id: skillId, managedVersion: { versionId: 'v2' } }]
                return { items: [{ managedVersion: { skillId, versionId: 'v2', revision: 1 } }] }
            }
        }
        const queries = {
            execute: async () => ({
                targetId: SKILL_EVOLUTION_TARGET,
                status: 'published',
                candidateInput: {
                    skillId,
                    snapshotId: randomUUID(),
                    baselineSnapshotId: randomUUID(),
                    suiteId: randomUUID(),
                    revision: 4,
                    requestIds: [row.id]
                },
                receipt: { resource: { resourceId: 'v2' } }
            })
        }
        const requests = db.getRepository(SkillImprovementRequest),
            executions = db.getRepository(XpertAgentExecution)
        const improvement = new SkillImprovementService(
            governance as never,
            requests,
            executions,
            {} as never,
            projects as never,
            commands as never,
            queries as never,
            {} as never,
            {} as never,
            {} as never
        )
        service = new SkillRequestService(
            governance as never,
            improvement,
            projects as never,
            { listReadable: async () => [{ projectId }] } as never,
            commands as never,
            queries as never,
            requests,
            executions
        )
    })
    it('accepts a child conversation thread and commits one verification for concurrent identical retries', async () => {
        await db
            .getRepository(ChatConversationThread)
            .save({ ...scope, id: randomUUID(), conversationId, threadId: 'child' })
        await db.getRepository(XpertAgentExecution).update({ id: executionId }, { threadId: 'child' })
        const results = await Promise.all(Array.from({ length: 5 }, () => service.verify(row.id, input())))
        expect(results.every((item) => item.progress === 'user_confirmed' && item.revision === 4)).toBe(true)
        expect((await db.getRepository(SkillImprovementRequest).findOneByOrFail({ id: row.id })).verification).toEqual(
            input()
        )
        await expect(service.verify(row.id, { ...input(), verdict: 'still_failing' })).rejects.toMatchObject({
            response: { code: 'skill_request_verification_complete' }
        })
    })
    it('rejects another execution owner even within the feedback author’s conversation, and rejects foreign conversation scope', async () => {
        const denied = () =>
            expect(service.verify(row.id, input())).rejects.toMatchObject({
                response: { code: 'skill_verification_execution_required' }
            })
        await db.getRepository(XpertAgentExecution).update({ id: executionId }, { createdById: otherId })
        expect(await service.verificationExecutions(row.id)).toEqual({ items: [] })
        await denied()
        await db.getRepository(XpertAgentExecution).update({ id: executionId }, { createdById: userId })
        await db.getRepository(ChatConversation).update({ id: conversationId }, { organizationId: randomUUID() })
        await denied()
        await db.getRepository(ChatConversation).update({ id: conversationId }, { ...scope, createdById: otherId })
        await denied()
        await db
            .getRepository(ChatConversation)
            .update({ id: conversationId }, { createdById: userId, projectId: randomUUID() })
        await denied()
        await db.getRepository(SkillImprovementRequest).update({ id: row.id }, { submittedById: otherId })
        await expect(service.verify(row.id, input())).rejects.toMatchObject({
            response: { code: 'skill_request_not_found' }
        })
    })
    it('rolls back feedback changes after an installation receipt when SQL persistence fails, allowing retry', async () => {
        await db
            .getRepository(SkillImprovementRequest)
            .update({ id: row.id }, { adoptionChoice: null, adoptedVersionId: null, adoptedAt: null, revision: 2 })
        const body = {
            expectedRevision: 2,
            choice: 'adopt' as const,
            adoption: { requestId: randomUUID(), projectId, versionId: 'v2', expectedRevision: 0 }
        }
        const repository = db.getRepository(SkillImprovementRequest),
            table = repository.metadata.tableName
        await db.query(
            `CREATE FUNCTION reject_request_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$`
        )
        await db.query(
            `CREATE TRIGGER reject_update BEFORE UPDATE ON "${table}" FOR EACH ROW EXECUTE FUNCTION reject_request_update()`
        )
        try {
            await expect(service.choose(row.id, body)).rejects.toThrow('test failure')
        } finally {
            await db.query(`DROP TRIGGER reject_update ON "${table}"`)
            await db.query('DROP FUNCTION reject_request_update()')
        }
        expect((await repository.findOneByOrFail({ id: row.id })).revision).toBe(2)
        await service.choose(row.id, body)
        expect(adopt.mock.calls.map(([command]) => command.input)).toEqual([body.adoption, body.adoption])
        expect((await repository.findOneByOrFail({ id: row.id })).revision).toBe(3)
    })
})
