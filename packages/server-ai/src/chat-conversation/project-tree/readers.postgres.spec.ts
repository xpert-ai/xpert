import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { readTreeExecutions } from './executions'
import { readTreeOutputs } from './outputs'
import { readTreePending } from './pending'
import { readConversationTasks } from '../../xpert-project/queries/handlers/conversation-tasks.handler'
import { ReadConversationTasksQuery } from '../../xpert-project/queries/index'
import { ChatConversation } from '../conversation.entity'

jest.mock('i18next', () => ({ t: (key: string) => key }))
jest.mock('../conversation.entity', () => ({ ChatConversation: class {} }))
jest.mock('../../xpert-project/services/project-access.service', () => ({ XpertProjectAccessService: class {} }))
jest.mock('@xpert-ai/server-core', () => ({}))
const url = process.env.XPERT_EXECUTION_TEST_DATABASE_URL
if (url && !new URL(url).pathname.includes('test')) throw new Error('Isolated test database required')
const integration = url ? describe : describe.skip
integration('Conversation tree bounded PostgreSQL readers', () => {
    const tenantId = randomUUID(),
        organizationId = randomUUID(),
        conversationId = randomUUID(),
        projectId = randomUUID(),
        threadId = randomUUID()
    const scope = { tenantId, organizationId, conversationId, threadId }
    const schema = 'conversation_tree_' + randomUUID().replaceAll('-', '')
    const root = randomUUID(),
        child = randomUUID(),
        grandchild = randomUUID(),
        foreign = randomUUID()
    const head = randomUUID(),
        previous = randomUUID(),
        hidden = randomUUID(),
        taskId = randomUUID()
    let db: DataSource
    beforeAll(async () => {
        db = await new DataSource({ type: 'postgres', url }).initialize()
        await db.query(`CREATE SCHEMA "${schema}"`)
        await db.query(`SET search_path TO "${schema}"`)
        await db.query(`CREATE TABLE chat_message (id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, "conversationId" uuid,
            "parentId" uuid, "executionId" uuid, "createdInThreadId" text, "taskSummary" json, "historicalAgentRuns" jsonb,
            "followUpStatus" text, "followUpMode" text, role text, "messageEnvelope" jsonb, "createdAt" timestamptz DEFAULT now(), "updatedAt" timestamptz DEFAULT now());
            CREATE TABLE chat_conversation_thread (id uuid, "tenantId" uuid, "organizationId" uuid, "conversationId" uuid, "threadId" text, "headMessageId" uuid);
            CREATE TABLE xpert_agent_execution (id uuid PRIMARY KEY, "parentId" uuid, "tenantId" uuid, "organizationId" uuid, "threadId" text, category text DEFAULT 'agent', title text, status text, "updatedAt" timestamptz DEFAULT now(), inputs json, outputs json);
            CREATE TABLE xpert_project_task (id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, "projectId" uuid, title text, status text, "updatedAt" timestamptz DEFAULT now());
            CREATE TABLE xpert_project_task_conversation (id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, "projectId" uuid, "conversationId" uuid, "taskId" uuid, "relationType" text);
            CREATE TABLE xpert_project_task_execution (id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, "projectId" uuid, "conversationId" uuid, "taskId" uuid, "agentExecutionId" uuid, "invocationId" uuid, "threadId" text, attempt int, status text, "updatedAt" timestamptz DEFAULT now())`)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        const output = (version: string, status = 'success') => ({
            id: version,
            title: 'Report',
            kind: 'document',
            status,
            resource: { type: 'artifact', artifactId: 'artifact', artifactVersionId: version }
        })
        for (const [id, parentId, run, summary] of [
            [previous, null, root, { version: 1, outputs: [output('v1'), output('v2', 'running')] }],
            [head, previous, null, { version: 1, outputs: [output('v1'), output('v3')] }],
            [hidden, previous, foreign, { version: 1, outputs: [output('hidden')] }]
        ])
            await db.query(
                `INSERT INTO chat_message (id,"tenantId","organizationId","conversationId","parentId","executionId","createdInThreadId",role,"taskSummary") VALUES ($1,$2,$3,$4,$5,$6,$7,'ai',$8)`,
                [id, tenantId, organizationId, conversationId, parentId, run, threadId, summary]
            )
        await db.query(`INSERT INTO chat_conversation_thread VALUES ($1,$2,$3,$4,$5,$6)`, [
            randomUUID(),
            tenantId,
            organizationId,
            conversationId,
            threadId,
            head
        ])
        for (const [id, parentId] of [
            [root, null],
            [child, root],
            [grandchild, child],
            [foreign, null]
        ])
            await db.query(
                `INSERT INTO xpert_agent_execution (id,"parentId","tenantId","organizationId","threadId",title,status,inputs,outputs) VALUES ($1,$2,$3,$4,$5,'Run','success','{"secret":"private"}','{"large":"payload"}')`,
                [id, parentId, tenantId, organizationId, threadId]
            )
        await db.query(
            `INSERT INTO xpert_project_task (id,"tenantId","organizationId","projectId",title,status) VALUES ($1,$2,$3,$4,'Task','review')`,
            [taskId, tenantId, organizationId, projectId]
        )
        for (const relation of ['origin', 'review'])
            await db.query(`INSERT INTO xpert_project_task_conversation VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
                randomUUID(),
                tenantId,
                organizationId,
                projectId,
                conversationId,
                taskId,
                relation
            ])
        for (let attempt = 1; attempt <= 3; attempt++)
            await db.query(
                `INSERT INTO xpert_project_task_execution (id,"tenantId","organizationId","projectId","conversationId","taskId",attempt,status) VALUES ($1,$2,$3,$4,$5,$6,$7,'succeeded')`,
                [
                    randomUUID(),
                    tenantId,
                    organizationId,
                    projectId,
                    attempt === 3 ? randomUUID() : conversationId,
                    taskId,
                    attempt
                ]
            )
    })
    afterAll(async () => {
        jest.restoreAllMocks()
        if (db) {
            await db.query(`DROP SCHEMA "${schema}" CASCADE`)
            await db.destroy()
        }
    })
    it('returns reply roots, direct children and grandchildren one level at a time, without private payloads', async () => {
        expect((await readTreeExecutions(db, scope, undefined, 20)).items.map((row) => row.id)).toEqual([root])
        const children = await readTreeExecutions(db, scope, undefined, 20, root)
        expect(children.items.map((row) => row.id)).toEqual([child])
        expect(children.items[0].expandable).toBe(true)
        expect((await readTreeExecutions(db, scope, undefined, 20, child)).items.map((row) => row.id)).toEqual([
            grandchild
        ])
        expect(JSON.stringify(children)).not.toMatch(/inputs|outputs|secret|payload/)
    })
    it('keeps tool and model spans in execution details instead of adding them as child Agents', async () => {
        await db.query(
            `INSERT INTO xpert_agent_execution (id,"parentId","tenantId","organizationId","threadId",category,title,status) VALUES ($1,$2,$3,$4,$5,'tool','Internal tool','success')`,
            [randomUUID(), root, tenantId, organizationId, threadId]
        )
        expect((await readTreeExecutions(db, scope, undefined, 20, root)).items.map((row) => row.id)).toEqual([child])
    })
    it('denies guessed parents and other branches, organizations and tenants', async () => {
        await expect(readTreeExecutions(db, scope, undefined, 20, foreign)).rejects.toThrow()
        await expect(
            readTreeExecutions(db, { ...scope, tenantId: randomUUID() }, undefined, 20, root)
        ).rejects.toThrow()
        await expect(
            readTreeExecutions(db, { ...scope, organizationId: randomUUID() }, undefined, 20, root)
        ).rejects.toThrow()
        expect((await readTreeExecutions(db, { ...scope, conversationId: randomUUID() }, undefined, 20)).items).toEqual(
            []
        )
    })
    it('paginates deduplicated completed outputs with immutable versions and branch isolation', async () => {
        const first = await readTreeOutputs(db, scope, undefined, 1)
        const second = await readTreeOutputs(db, scope, first.nextCursor, 1)
        expect(first.nextCursor).toBeTruthy()
        expect(second.nextCursor).toBeNull()
        expect(new Set([...first.items, ...second.items].map((row) => row.versionId))).toEqual(new Set(['v1', 'v3']))
        expect((await readTreeOutputs(db, { ...scope, organizationId: randomUUID() }, undefined, 20)).items).toEqual([])
    })
    it('deduplicates task relations and paginates only attempts tied to the conversation', async () => {
        const query = (cursor?: string, parent?: string, limit = 20) =>
            new ReadConversationTasksQuery(projectId, conversationId, 'assistant', cursor, limit, parent)
        const tasks = await readConversationTasks(db, query())
        expect(tasks.items).toHaveLength(1)
        expect(tasks.items[0].relations).toEqual(['execution', 'origin', 'review'])
        const first = await readConversationTasks(db, query(undefined, taskId, 1))
        const second = await readConversationTasks(db, query(first.nextCursor, taskId, 1))
        expect(first.nextCursor).toBeTruthy()
        expect(second.nextCursor).toBeNull()
        expect(new Set([...first.items, ...second.items].map((row) => row.attempt))).toEqual(new Set([1, 2]))
        expect(tasks.items[0].status).toBe('review')
    })
    it('provides a resumable pending entry without exposing approval arguments', async () => {
        const conversation = Object.assign(new ChatConversation(), {
            status: 'interrupted',
            operation: { tasks: [{ args: { secret: 'private' } }] }
        })
        const page = await readTreePending(db, scope, conversation, undefined, 20)
        expect(page.items).toHaveLength(1)
        expect(page.items[0].kind).toBe('attention')
        expect(JSON.stringify(page)).not.toMatch(/private|secret|args/)
        expect((await readTreePending(db, scope, conversation, 'interrupt', 20)).items).toEqual([])
    })
})
