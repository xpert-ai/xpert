import { observationActivityCenterCases } from './observation-activity-center.test-fixture'
import { DataSource, EntitySchema, type QueryRunner } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { MembershipLedgerSourceEnum, executionObservationQuerySchema } from '@xpert-ai/contracts'
import { ExecutionControl } from '../../execution-control/execution-control.entity'
import { XpertAgentExecution } from '../agent-execution.entity'
import { Xpert } from '../../xpert/xpert.entity'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { MembershipPointLedger } from '../../membership/membership-point-ledger.entity'
import { ExecutionObservationService } from './observation.service'
import { ObservationAccessService } from './observation-access.service'
import { ObservationUsageService } from './observation-usage.service'
import { observationBase, selectObservations } from './observation-query'
import { selectObservationActivity } from './observation-activity'
import { DisplaySnapshotCapture } from '../../shared/stream/display-snapshot/display-snapshot.capture'
import { checkpointObservationCases } from './observation-checkpoint.test-fixture'
import { observationQueryCases } from './observation-query.test-fixture'

const postgres = process.env.EXECUTION_OBSERVABILITY_PG_E2E === '1' ? describe : describe.skip
const shared = { tenantId: { type: 'uuid' as const }, organizationId: { type: 'uuid' as const } }
const schemas = [
    new EntitySchema<ExecutionControl>({
        name: 'ObservationControlFixture',
        target: ExecutionControl,
        tableName: 'observation_control_fixture',
        columns: {
            ...shared,
            id: { type: 'uuid', primary: true },
            executionId: { type: 'uuid' },
            rootExecutionId: { type: 'uuid' },
            createdAt: { type: 'timestamptz' },
            ancestors: { type: 'jsonb' },
            work: { type: 'jsonb' }
        }
    }),
    new EntitySchema<XpertAgentExecution>({
        name: 'ObservationExecutionFixture',
        target: XpertAgentExecution,
        tableName: 'observation_execution_fixture',
        columns: {
            ...shared,
            id: { type: 'uuid', primary: true },
            xpertId: { type: 'uuid', nullable: true },
            parentId: { type: 'uuid', nullable: true },
            threadId: { type: String, nullable: true },
            title: { type: String, nullable: true },
            status: { type: String, nullable: true },
            metadata: { type: 'jsonb', nullable: true },
            createdById: { type: 'uuid', nullable: true },
            createdAt: { type: 'timestamptz' },
            completedAt: { type: 'timestamptz', nullable: true },
            elapsedTime: { type: 'double precision', nullable: true },
            error: { type: String, nullable: true },
            category: { type: String, nullable: true },
            type: { type: String, nullable: true }
        }
    }),
    new EntitySchema<Xpert>({
        name: 'ObservationAssistantFixture',
        target: Xpert,
        tableName: 'observation_assistant_fixture',
        columns: {
            ...shared,
            deletedAt: { type: 'timestamptz', nullable: true, deleteDate: true },
            id: { type: 'uuid', primary: true },
            name: { type: String },
            title: { type: String, nullable: true },
            avatar: { type: 'json', nullable: true },
            workspaceId: { type: 'uuid', nullable: true }
        }
    }),
    new EntitySchema<XpertWorkspace>({
        name: 'ObservationWorkspaceFixture',
        target: XpertWorkspace,
        tableName: 'observation_workspace_fixture',
        columns: { ...shared, id: { type: 'uuid', primary: true }, name: { type: String } }
    }),
    new EntitySchema<ChatConversation>({
        name: 'ObservationConversationFixture',
        target: ChatConversation,
        tableName: 'observation_conversation_fixture',
        columns: { ...shared, id: { type: 'uuid', primary: true }, from: { type: String, nullable: true } }
    }),
    new EntitySchema<ChatConversationThread>({
        name: 'ObservationThreadFixture',
        target: ChatConversationThread,
        tableName: 'observation_thread_fixture',
        columns: {
            ...shared,
            id: { type: 'uuid', primary: true },
            threadId: { type: String },
            conversationId: { type: 'uuid' },
            parentThreadId: { type: String, nullable: true },
            runControl: { type: 'jsonb', nullable: true },
            metadata: { type: 'jsonb', nullable: true },
            forkedFromMessageId: { type: 'uuid', nullable: true }
        }
    }),
    new EntitySchema<MembershipPointLedger>({
        name: 'ObservationLedgerFixture',
        target: MembershipPointLedger,
        tableName: 'observation_ledger_fixture',
        columns: {
            ...shared,
            organizationId: { type: String },
            id: { type: 'uuid', primary: true },
            originExecutionId: { type: 'uuid' },
            source: { type: String },
            recordedAt: { type: 'timestamptz' },
            totalTokens: { type: 'bigint', nullable: true },
            pricingStatus: { type: String, nullable: true },
            priceCurrency: { type: String, nullable: true },
            priceAmount: { type: 'numeric', nullable: true }
        }
    })
]
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tenant = uuid(1),
    organization = uuid(2),
    user = uuid(3),
    assistant = uuid(4),
    workspace = uuid(5),
    conversation = uuid(6)
const at = (minute: number) => new Date(Date.parse('2026-10-26T02:00:00Z') + minute * 60000).toISOString()
const input = executionObservationQuerySchema.parse({ from: at(0), to: at(45), asOf: at(45), pageSize: 2 })

postgres('execution observability PostgreSQL contract (connection-local fixtures only)', () => {
    let db: DataSource, runner: QueryRunner, service: ExecutionObservationService
    let usage: ObservationUsageService
    let api: ReturnType<ExecutionObservationService['createScopedApi']>
    beforeAll(async () => {
        db = new DataSource({
            type: 'postgres',
            host: process.env.DB_HOST ?? '127.0.0.1',
            port: Number(process.env.DB_PORT ?? 5432),
            username: process.env.DB_USER,
            password: process.env.DB_PASS,
            database: process.env.DB_NAME,
            entities: schemas,
            synchronize: false,
            migrationsRun: false,
            installExtensions: false
        })
        await db.initialize()
        runner = db.createQueryRunner()
        await runner.connect()
        // TEMP tables disappear with this connection. No stored platform table is created, modified or cleared.
        await runner.query(`CREATE TEMP TABLE observation_control_fixture (id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid,
            "executionId" uuid UNIQUE, "rootExecutionId" uuid, "createdAt" timestamptz, ancestors jsonb, work jsonb)`)
        const common = '"tenantId" uuid, "organizationId" uuid'
        await runner.query(`CREATE TEMP TABLE chat_run_display_snapshot ("threadId" varchar(100), "runId" uuid,
            "tenantId" uuid, "organizationId" uuid, snapshot jsonb, "savedAt" timestamptz,
            PRIMARY KEY ("threadId", "runId"))`)
        await runner.query(
            `CREATE TEMP TABLE observation_execution_fixture (id uuid PRIMARY KEY, ${common}, "xpertId" uuid, "parentId" uuid, "threadId" text, title text, status text, metadata jsonb, "createdById" uuid, "createdAt" timestamptz, "completedAt" timestamptz, "elapsedTime" double precision, error text, category text, type text)`
        )
        await runner.query(`CREATE TEMP TABLE chat_message (id uuid PRIMARY KEY, ${common}, "executionId" uuid,
            role text, "deletedAt" timestamptz, "createdAt" timestamptz, "updatedAt" timestamptz, content json, events json,
            "createdInThreadId" text)`)
        await runner.query(`CREATE TEMP TABLE copilot_checkpoint (id uuid PRIMARY KEY, ${common}, thread_id text,
            checkpoint_ns text, checkpoint_id text, "createdAt" timestamptz,
            UNIQUE ("tenantId", "organizationId", thread_id, checkpoint_ns, checkpoint_id))`)
        await runner.query(`CREATE TEMP TABLE copilot_checkpoint_writes (id uuid PRIMARY KEY, ${common}, thread_id text,
            checkpoint_ns text, checkpoint_id text, type text, channel text, "createdAt" timestamptz, "updatedAt" timestamptz)`)
        await runner.query('CREATE INDEX ON copilot_checkpoint_writes (thread_id, checkpoint_ns, checkpoint_id)')
        await runner.query('CREATE INDEX ON observation_execution_fixture ("parentId", "tenantId", "organizationId")')
        await runner.query(
            `CREATE TEMP TABLE observation_assistant_fixture (id uuid PRIMARY KEY, ${common}, "deletedAt" timestamptz, name text, title text, avatar json, "workspaceId" uuid)`
        )
        await runner.query(
            `CREATE TEMP TABLE observation_workspace_fixture (id uuid PRIMARY KEY, ${common}, name text)`
        )
        await runner.query(
            `CREATE TEMP TABLE observation_conversation_fixture (id uuid PRIMARY KEY, ${common}, "from" text)`
        )
        await runner.query(
            `CREATE TEMP TABLE observation_thread_fixture (id uuid PRIMARY KEY, ${common}, "threadId" text UNIQUE, "conversationId" uuid, "parentThreadId" text, "forkedFromMessageId" uuid, "runControl" jsonb, metadata jsonb)`
        )
        await runner.query(
            `CREATE TEMP TABLE observation_ledger_fixture (id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" varchar, "originExecutionId" uuid, source text, "recordedAt" timestamptz, "totalTokens" bigint, "pricingStatus" text, "priceCurrency" text, "priceAmount" numeric)`
        )
        await runner.query(
            'INSERT INTO observation_assistant_fixture (id,"tenantId","organizationId",name,"workspaceId") VALUES ($1,$2,$3,$4,$5)',
            [assistant, tenant, organization, 'Assistant A', workspace]
        )
        await runner.query(
            'INSERT INTO observation_workspace_fixture (id,"tenantId","organizationId",name) VALUES ($1,$2,$3,$4)',
            [workspace, tenant, organization, 'Workspace A']
        )
        await runner.query(
            'INSERT INTO observation_conversation_fixture (id,"tenantId","organizationId","from") VALUES ($1,$2,$3,$4)',
            [conversation, tenant, organization, 'web']
        )
        await runner.query(
            'INSERT INTO observation_thread_fixture (id,"tenantId","organizationId","threadId","conversationId") VALUES ($1,$2,$3,$4,$5)',
            [uuid(7), tenant, organization, 'branch-a', conversation]
        )
        const add = async (
            id: number,
            start: number,
            end: number | null,
            status: string,
            org = organization,
            parent: string | null = null,
            metadata = {}
        ) =>
            runner.query(
                'INSERT INTO observation_execution_fixture (id,"tenantId","organizationId","xpertId","parentId","threadId",title,status,metadata,"createdById","createdAt","completedAt","elapsedTime",error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
                [
                    uuid(id),
                    tenant,
                    org,
                    assistant,
                    parent,
                    'branch-a',
                    id === 10 ? '100% task' : `Task ${id}`,
                    status,
                    metadata,
                    user,
                    at(start),
                    end === null ? null : at(end),
                    end === null ? null : (end - start) * 60000,
                    status === 'error' ? 'secret fixture error body' : null
                ]
            )
        await runner.query('UPDATE observation_assistant_fixture SET title = $1 WHERE id = $2', [
            'Display Assistant A',
            assistant
        ])
        await add(10, -5, 8, 'success')
        await add(11, 3, 12, 'error')
        await add(12, 20, null, 'running')
        await add(13, 30, null, 'pending')
        await add(14, 31, null, 'success')
        await add(15, 32, null, 'legacy-status')
        await add(16, 0, 45, 'success', uuid(99))
        await add(17, 4, 7, 'success', organization, uuid(11), { invocationKind: 'external_assistant' })
        await add(18, -10, 0, 'success')
        await add(19, 45, 50, 'success')
        await add(20, 10, 10, 'success')
        // Only Xpert inherits WorkspaceBaseEntity's delete-date column. Executions, threads,
        // conversations, workspaces and ledger records have no soft-delete column.
        await runner.query(
            'INSERT INTO observation_assistant_fixture (id,"tenantId","organizationId",name,"workspaceId","deletedAt") VALUES ($1,$2,$3,$4,$5,now())',
            [uuid(22), tenant, organization, 'Removed assistant', workspace]
        )
        await add(21, 1, 2, 'success')
        await runner.query('UPDATE observation_execution_fixture SET "xpertId" = $1 WHERE id = $2', [
            uuid(22),
            uuid(21)
        ])
        for (const [id, executionId, currency, amount, pricing, org, tokens] of [
            [30, 10, 'USD', '1.25', 'priced', organization, 100],
            [31, 11, 'EUR', '2', 'priced', organization, 200],
            [32, 12, 'USD', null, 'priced', organization, 50],
            [33, 17, 'USD', '99', 'priced', organization, 999],
            [34, 10, 'USD', '88', 'priced', uuid(99), 888]
        ] as const)
            await runner.query(
                'INSERT INTO observation_ledger_fixture (id,"tenantId","organizationId","originExecutionId",source,"recordedAt","totalTokens","pricingStatus","priceCurrency","priceAmount") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
                [
                    uuid(id),
                    tenant,
                    org,
                    uuid(executionId),
                    MembershipLedgerSourceEnum.ModelUsage,
                    at(40),
                    tokens,
                    pricing,
                    currency,
                    amount
                ]
            )
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(user)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenant)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organization)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        const access = new ObservationAccessService(
            { findOne: async () => null },
            { existsBy: async () => false },
            { existsBy: async () => false },
            { findOne: async () => null },
            { execute: jest.fn() }
        )
        jest.spyOn(access, 'assert').mockResolvedValue(undefined) // Authorization has separate role/revocation tests.
        usage = new ObservationUsageService(runner.manager.getRepository(MembershipPointLedger))
        service = new ExecutionObservationService(runner.manager.getRepository(XpertAgentExecution), access, usage)
        api = service.createScopedApi({ tenantId: tenant, organizationId: organization, userId: user })
    }, 30000)
    afterAll(async () => {
        jest.restoreAllMocks()
        await runner?.release()
        await db?.destroy()
    })

    checkpointObservationCases(() => ({ runner, api }))
    observationQueryCases(() => ({ runner, api }))

    observationActivityCenterCases(() => ({ runner, api }))

    it('filters scope and half-open edges while retaining executions of a soft-deleted Assistant', async () => {
        const first = await api.query(input),
            second = await api.query({ ...input, page: 2 })
        expect((await api.query({ ...input, search: 'Display Assistant' })).total).toBe(7)
        expect(first.total).toBe(8)
        expect(first.items).toHaveLength(2)
        expect(new Set([...first.items, ...second.items].map((row) => row.id)).size).toBe(4)
        expect((await api.query({ ...input, search: '100%' })).items.map((row) => row.id)).toEqual([uuid(10)])
        expect((await api.query({ ...input, statuses: ['unknown'] })).items.map((row) => row.id)).toEqual([uuid(15)])
    })
    it('keeps summaries independent of pages and retains missing phase/end evidence', async () => {
        const summary = await api.summary({ ...input, page: 9, pageSize: 1 })
        expect(summary.total).toBe(8)
        expect(summary.peakOverlap).toBe(2)
        expect(summary.unknownEnds).toBe(4)
        expect(summary.conversations).toBe(1)
        expect(summary.durationSamples).toBe(4)
        expect(summary.usage).toMatchObject({
            records: 3,
            totalTokens: 350,
            coveredExecutions: 3,
            unpricedRecords: 1,
            currencies: [
                { currency: 'EUR', amount: 2 },
                { currency: 'USD', amount: 1.25 }
            ]
        })
        expect((await api.overview(input)).assistants.find((row) => row.id === assistant)?.total).toBe(7)
    })
    it('loads only compact overview data and defers ledger/detail reads until requested', async () => {
        await runner.query('UPDATE observation_assistant_fixture SET avatar = $1 WHERE id = $2', [
            JSON.stringify({ emoji: { id: 'memo' } }),
            assistant
        ])
        const ledger = jest.spyOn(usage, 'summarize')
        const overview = await api.overview(input)
        expect(ledger).not.toHaveBeenCalled()
        expect(overview.summary).not.toHaveProperty('usage')
        expect(overview).not.toHaveProperty('executions')
        expect(overview.assistants.find((row) => row.id === assistant)).toMatchObject({
            avatar: { emoji: { id: 'memo', unified: '1f4dd' } },
            failures: [{ id: uuid(11), completedAt: at(12) }]
        })
        const first = await api.query({ ...overview.query, assistantId: assistant, pageSize: 2 })
        const second = await api.query({ ...overview.query, assistantId: assistant, pageSize: 2, page: 2 })
        expect(first.total).toBe(7)
        expect(first.items.every((row) => row.assistantId === assistant)).toBe(true)
        expect(new Set([...first.items, ...second.items].map((row) => row.id)).size).toBe(4)
        await api.summary(overview.query)
        expect(ledger).toHaveBeenCalledTimes(1)
        ledger.mockRestore()
    })
    it('groups whole conversations before pagination and distinguishes thread branches from child calls', async () => {
        const rootQuery = {
            ...input,
            assistantId: assistant,
            countingUnit: 'assistant_invocation' as const,
            pageSize: 1
        }
        const conversations = await api.conversations(rootQuery)
        expect(conversations.total).toBe(1)
        expect(conversations.items[0]).toMatchObject({
            conversationId: conversation,
            total: 8,
            threads: 1,
            branches: 0,
            childExecutions: 1
        })
        expect((await api.conversations({ ...rootQuery, page: 2 })).items).toHaveLength(0)
        expect(
            (await api.query({ ...rootQuery, conversationId: conversation, threadId: 'branch-a', pageSize: 100 })).total
        ).toBe(8)
        expect((await api.query({ ...rootQuery, conversationId: uuid(99) })).total).toBe(0)
        expect((await api.query({ ...rootQuery, threadId: 'foreign-thread' })).total).toBe(0)
        await expect(api.conversations(input)).rejects.toThrow()
        await runner.query(
            'INSERT INTO observation_thread_fixture (id,"tenantId","organizationId","threadId","conversationId","parentThreadId","forkedFromMessageId") VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [uuid(70), tenant, organization, 'branch-b', conversation, 'branch-a', uuid(71)]
        )
        await runner.query('UPDATE observation_execution_fixture SET "threadId" = $1 WHERE id = $2', [
            'branch-b',
            uuid(17)
        ])
        try {
            const branchSummary = await api.conversations(rootQuery)
            expect(branchSummary.items[0]).toMatchObject({ total: 8, threads: 2, branches: 1, childExecutions: 1 })
            expect(
                (await api.query({ ...rootQuery, conversationId: conversation, threadId: 'branch-b' })).items[0]
            ).toMatchObject({ parentThreadId: 'branch-a', forkedFromMessageId: uuid(71) })
        } finally {
            await runner.query('UPDATE observation_execution_fixture SET "threadId" = $1 WHERE id = $2', [
                'branch-a',
                uuid(17)
            ])
            await runner.query('DELETE FROM observation_thread_fixture WHERE id = $1', [uuid(70)])
        }
    })
    it('counts delegated Assistant calls only when explicitly requested', async () => {
        const result = await api.query({ ...input, countingUnit: 'assistant_invocation', pageSize: 100 })
        expect(result.total).toBe(9)
        expect(result.items.find((row) => row.id === uuid(17))?.invocationKind).toBe('external_assistant')
    })
    it('authorizes detail and child lookups in the same scope without leaking error bodies', async () => {
        const detail = await api.get({ executionId: uuid(11) })
        expect(detail.item.hasError).toBe(true)
        expect(detail.item.endKnown).toBe(true)
        expect((await api.get({ executionId: uuid(12) })).item.endKnown).toBe(false)
        expect(detail.item).not.toHaveProperty('error')
        expect(detail.children.map((row) => row.id)).toEqual([uuid(17)])
        await expect(api.get({ executionId: uuid(16) })).rejects.toThrow()
    })
    it('clips inactivity consistently and reads only receipts owned by the scoped execution tree', async () => {
        const control = async (
            id: number,
            executionId: number,
            rootId: number,
            org: string,
            ancestors: number[],
            work: object[]
        ) =>
            runner.query('INSERT INTO observation_control_fixture VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [
                uuid(id),
                tenant,
                org,
                uuid(executionId),
                uuid(rootId),
                at(20),
                JSON.stringify(ancestors.map(uuid)),
                JSON.stringify(work)
            ])
        try {
            await control(
                301,
                12,
                12,
                organization,
                [12],
                [
                    { id: 'own', executionId: uuid(12), startedAt: at(21), settledAt: at(22), settled: true },
                    { id: 'foreign', executionId: uuid(16), startedAt: at(44), settled: false }
                ]
            )
            await control(302, 16, 12, uuid(99), [12, 16], [])
            // Only freeze the observation clock; PostgreSQL I/O and timeout scheduling stay real.
            jest.useFakeTimers({
                now: new Date(at(45)),
                doNotFake: [
                    'hrtime',
                    'nextTick',
                    'performance',
                    'queueMicrotask',
                    'setImmediate',
                    'clearImmediate',
                    'setInterval',
                    'clearInterval',
                    'setTimeout',
                    'clearTimeout'
                ]
            })
            const query = {
                ...input,
                threadId: 'branch-a',
                statuses: ['running' as const]
            }
            const result = await api.query(query)
            expect(result.items[0]).toMatchObject({
                status: 'running',
                completedAt: null,
                activity: {
                    lastToolStartedAt: at(21),
                    lastToolCompletedAt: at(22),
                    lastActivityAt: at(22)
                },
                assessment: { state: 'suspected_stale', endAt: at(22) }
            })
            expect(result.items[0].activity).not.toHaveProperty('receipts')
            const overview = await api.overview(query)
            expect(overview.summary.displayStatuses).toMatchObject({ running: 0, suspected_stale: 1 })
            expect(overview.summary.overlap).toMatchObject([
                { start: at(20), end: at(22), count: 1, displayStatuses: { suspected_stale: 1, running: 0 } }
            ])
            expect(overview.assistants[0].overlap).toEqual(overview.summary.overlap)
            const conversations = await api.conversations({ ...query, assistantId: assistant })
            expect(conversations.items[0].overlap).toEqual(overview.summary.overlap)
            expect((await api.get({ executionId: uuid(12) })).item.assessment?.state).toBe('suspected_stale')
            const successBefore = (await api.overview({ ...query, statuses: undefined })).summary.displayStatuses
                .success
            // A new receipt on the same execution restores every presentation, without a status rewrite.
            await runner.query('UPDATE observation_control_fixture SET work = work || $1::jsonb WHERE id = $2', [
                JSON.stringify([
                    { id: 'resumed', executionId: uuid(12), startedAt: at(43), settledAt: at(44), settled: true }
                ]),
                uuid(301)
            ])
            expect((await api.query(query)).items[0].assessment).toMatchObject({ state: 'running', endAt: at(45) })
            expect((await api.overview(query)).summary.displayStatuses).toMatchObject({
                running: 1,
                suspected_stale: 0
            })
            expect(
                (await api.conversations({ ...query, assistantId: assistant })).items[0].displayStatuses
            ).toMatchObject({ running: 1, suspected_stale: 0 })
            expect((await api.get({ executionId: uuid(12) })).item.assessment?.state).toBe('running')
            // Keep the display cutoff fixed before the resumed receipt: all APIs still assess current evidence.
            const fixed = { ...query, asOf: at(30), search: 'Task 12' }
            const resumed = (await api.query(fixed)).items[0]
            expect(resumed.assessment).toEqual((await api.get({ executionId: uuid(12) })).item.assessment)
            const fixedSummary = await api.summary(fixed)
            expect(fixedSummary.displayStatuses.running).toBe(1)
            expect(fixedSummary.overlap).toMatchObject([{ start: at(20), end: at(30), count: 1 }])
            expect((await api.overview(fixed)).assistants[0].overlap).toEqual(fixedSummary.overlap)
            expect((await api.conversations({ ...fixed, assistantId: assistant })).items[0].overlap).toEqual(
                fixedSummary.overlap
            )
            await runner.query(
                'UPDATE observation_execution_fixture SET status = $1, "completedAt" = $2 WHERE id = $3',
                ['success', at(45), uuid(12)]
            )
            expect((await api.get({ executionId: uuid(12) })).item.assessment).toMatchObject({
                state: 'success',
                endAt: at(45)
            })
            expect((await api.overview({ ...query, statuses: undefined })).summary.displayStatuses).toMatchObject({
                running: 0,
                suspected_stale: 0,
                success: successBefore + 1
            })
            const finishedQuery = { ...fixed, statuses: undefined }
            expect((await api.query(finishedQuery)).items[0].assessment).toMatchObject({
                state: 'success',
                endAt: at(45)
            })
            const finishedSummary = await api.summary(finishedQuery)
            expect(finishedSummary.unknownEnds).toBe(0)
            expect(finishedSummary.overlap).toMatchObject([
                { start: at(20), end: at(30), displayStatuses: { success: 1 } }
            ])
            expect((await api.overview(finishedQuery)).assistants[0].overlap).toEqual(finishedSummary.overlap)
            expect((await api.conversations({ ...finishedQuery, assistantId: assistant })).items[0].overlap).toEqual(
                finishedSummary.overlap
            )
            await runner.query(
                'UPDATE observation_execution_fixture SET status = $1, "completedAt" = NULL WHERE id = $2',
                ['running', uuid(12)]
            )
            await runner.query('UPDATE observation_control_fixture SET work = work - 2 WHERE id = $1', [uuid(301)])
            // Process ownership without activity events must not keep a quiet execution blue.
            await runner.query('UPDATE observation_thread_fixture SET metadata = $1 WHERE "threadId" = $2', [
                JSON.stringify({
                    chatkitRunLease: { version: 2, executionId: uuid(12), ownerId: 'private-owner', claimId: uuid(13) }
                }),
                'branch-a'
            ])
            expect((await api.query(query)).items[0].assessment).toMatchObject({
                state: 'suspected_stale',
                endAt: at(22)
            })
            expect(JSON.stringify((await api.query(query)).items[0])).not.toContain('private-owner')
            await runner.query('UPDATE observation_thread_fixture SET metadata = NULL')
            await runner.query('UPDATE observation_thread_fixture SET "runControl" = $1 WHERE "threadId" = $2', [
                JSON.stringify({ executionId: uuid(12), state: 'input_wait' }),
                'branch-a'
            ])
            expect((await api.query(query)).items[0].assessment).toMatchObject({ state: 'waiting', endAt: at(22) })
            await runner.query('UPDATE observation_thread_fixture SET "runControl" = $1 WHERE "threadId" = $2', [
                JSON.stringify({ executionId: uuid(11), state: 'input_wait' }),
                'branch-a'
            ])
            expect((await api.query(query)).items[0].assessment?.state).toBe('suspected_stale')
        } finally {
            jest.useRealTimers()
            await runner.query(
                'UPDATE observation_execution_fixture SET status = $1, "completedAt" = NULL WHERE id = $2',
                ['running', uuid(12)]
            )
            await runner.query('DELETE FROM observation_control_fixture')
            await runner.query('UPDATE observation_thread_fixture SET "runControl" = NULL, metadata = NULL')
        }
    })
    it('reads scoped persisted tools, nested executions and reply timestamps without fabricating completion', async () => {
        const root = uuid(9100),
            child = uuid(9101),
            grandchild = uuid(9102)
        const add = (
            id: string,
            parent: string | null,
            start: number,
            end: number | null,
            status = 'running',
            org = organization,
            ownTenant = tenant
        ) =>
            runner.query(
                `INSERT INTO observation_execution_fixture
                (id,"parentId","tenantId","organizationId","xpertId","threadId",title,status,category,type,"createdAt","completedAt","elapsedTime")
                VALUES ($1,$2,$3,$4,$5,'stored-fixture','Stored fixture',$6,'workflow','tool',$7,$8,999999)`,
                [id, parent, ownTenant, org, assistant, status, at(start), end === null ? null : at(end)]
            )
        const message = (
            id: number,
            content: object[],
            events: object[] = [],
            org = organization,
            ownTenant = tenant,
            role = 'ai',
            deleted = false
        ) =>
            runner.query(
                `INSERT INTO chat_message (id,"tenantId","organizationId","executionId",role,"deletedAt","createdAt","updatedAt",content,events)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9)`,
                [
                    uuid(id),
                    ownTenant,
                    org,
                    root,
                    role,
                    deleted ? at(44) : null,
                    at(44),
                    JSON.stringify(content),
                    JSON.stringify(events)
                ]
            )
        const reply = (minute: number) => ({
            type: 'text',
            text: 'private reply \u0000 body',
            created_date: at(minute)
        })
        const tool = (start: number, end: number) => ({
            category: 'Tool',
            type: 'tool',
            status: 'success',
            created_date: at(start),
            end_date: at(end),
            output: { created_date: at(44), secret: 'private payload' }
        })
        const query = { ...input, search: 'Stored fixture' }
        try {
            jest.useFakeTimers({
                now: new Date(at(45)),
                doNotFake: [
                    'hrtime',
                    'nextTick',
                    'performance',
                    'queueMicrotask',
                    'setImmediate',
                    'clearImmediate',
                    'setInterval',
                    'clearInterval',
                    'setTimeout',
                    'clearTimeout'
                ]
            })
            await add(root, null, 0, null)
            await runner.query("UPDATE observation_execution_fixture SET category='agent', type=NULL WHERE id=$1", [
                root
            ])
            await add(child, root, 2, 3, 'success')
            await add(grandchild, child, 6, null)
            await add(uuid(9103), grandchild, 44, null, 'pending')
            await add(uuid(9104), root, 44, 44, 'success', uuid(99))
            await add(uuid(9105), root, 44, 44, 'success', organization, uuid(99))
            await add(uuid(9106), root, 60, 61, 'success')
            await message(
                9200,
                [{ type: 'component', data: tool(8, 9), executionId: grandchild }, reply(10)],
                [tool(12, 13)]
            )
            await message(9201, [reply(44)], [], uuid(99))
            await message(9202, [reply(44)], [], organization, uuid(99))
            await message(9203, [reply(44)], [], organization, tenant, 'human')
            await message(9204, [reply(44)], [], organization, tenant, 'ai', true)
            await message(9205, [
                { ...reply(44), executionId: uuid(999) },
                { ...reply(44), runId: uuid(999) },
                { ...reply(44), data: { executionId: uuid(999) } },
                { type: 'component', data: { ...tool(42, 43), executionId: uuid(999) } },
                { type: 'component', data: ['not a tool'] },
                { ...reply(44), created_date: 'not-a-date' },
                reply(60)
            ])
            const item = (await api.query(query)).items[0]
            expect(item).toMatchObject({
                completedAt: null,
                activity: {
                    lastToolStartedAt: at(12),
                    lastToolCompletedAt: at(13),
                    lastEventAt: at(10),
                    lastActivityAt: at(13)
                },
                assessment: { state: 'suspected_stale', endAt: at(13) }
            })
            expect(JSON.stringify(item)).not.toMatch(/private reply|private payload/)
            const overview = await api.overview(query)
            expect(overview.summary.overlap).toMatchObject([{ start: at(0), end: at(13), count: 1 }])
            expect(overview.assistants[0].overlap).toEqual(overview.summary.overlap)
            expect((await api.get({ executionId: root })).item.activity).toEqual(item.activity)
            // Database saves and text without a receipt timestamp are not reply events.
            await message(9206, [{ type: 'text', text: 'placeholder' }])
            expect((await api.query(query)).items[0].activity).toEqual(item.activity)
            await message(9207, [reply(44)])
            const resumed = (await api.query(query)).items[0]
            expect(resumed).toMatchObject({
                status: 'running',
                completedAt: null,
                activity: { lastEventAt: at(44) },
                assessment: { state: 'running', endAt: at(45) }
            })
            expect((await api.overview(query)).summary.overlap).toMatchObject([{ start: at(0), end: at(45), count: 1 }])
            await runner.query('DELETE FROM chat_message WHERE "executionId"=$1', [root])
            expect((await api.query(query)).items[0]).toMatchObject({
                activity: { lastToolStartedAt: at(6), lastToolCompletedAt: at(3), lastActivityAt: at(6) },
                assessment: { endAt: at(6) }
            })
            await runner.query(`INSERT INTO chat_run_display_snapshot VALUES ('stored-fixture',$1,$2,$3,$4,$5)`, [
                grandchild,
                tenant,
                organization,
                JSON.stringify({
                    lastEventAt: at(40),
                    messages: [
                        {
                            role: 'ai',
                            executionId: grandchild,
                            content: [{ ...reply(41), text: 'snapshot reply' }],
                            events: []
                        }
                    ]
                }),
                at(44)
            ])
            expect((await api.query(query)).items[0].activity.lastEventAt).toBe(at(41))
            await runner.query('DELETE FROM chat_run_display_snapshot WHERE "runId"=$1', [grandchild])
            // An execution row alone supplies a creation point, not a last reply or completion.
            await runner.query('DELETE FROM observation_execution_fixture WHERE "parentId"=$1 OR id=$2', [child, child])
            expect((await api.query(query)).items[0].assessment).toEqual({ state: 'unverified', endAt: null })
        } finally {
            jest.useRealTimers()
            await runner.query('DELETE FROM chat_message WHERE "executionId"=$1', [root])
            await runner.query('DELETE FROM chat_run_display_snapshot WHERE "runId"=$1', [grandchild])
            await runner.query('DELETE FROM observation_execution_fixture WHERE id >= $1 AND id <= $2', [
                root,
                uuid(9105)
            ])
        }
    })
    it('counts new reply events, preserves a continuous span, and ignores save times or other execution scopes', async () => {
        const query = { ...input, asOf: at(30), search: 'Task 12' }
        const capture = new DisplaySnapshotCapture()
        const save = async (
            snapshot: object,
            runId = uuid(12),
            ownTenant = tenant,
            ownOrg = organization,
            threadId = 'branch-a'
        ) =>
            runner.query(
                `INSERT INTO chat_run_display_snapshot VALUES ($1,$2,$3,$4,$5,$6)
                ON CONFLICT ("threadId","runId") DO UPDATE SET snapshot = EXCLUDED.snapshot,
                "tenantId" = EXCLUDED."tenantId", "organizationId" = EXCLUDED."organizationId", "savedAt" = EXCLUDED."savedAt"`,
                [threadId, runId, ownTenant, ownOrg, JSON.stringify(snapshot), at(60)]
            )
        try {
            // Freeze the observation clock without replacing timers needed for PostgreSQL I/O.
            jest.useFakeTimers({
                now: new Date(at(45)),
                doNotFake: [
                    'hrtime',
                    'nextTick',
                    'performance',
                    'queueMicrotask',
                    'setImmediate',
                    'clearImmediate',
                    'setInterval',
                    'clearInterval',
                    'setTimeout',
                    'clearTimeout'
                ]
            })
            jest.setSystemTime(new Date(at(20)))
            const first = capture.capture({
                type: 'event',
                event: 'on_message_start',
                data: { id: 'reply', role: 'ai', executionId: uuid(12), content: '' }
            })!
            await save(first)
            jest.setSystemTime(new Date(at(45)))
            expect((await api.query(query)).items[0].assessment).toEqual({ state: 'suspected_stale', endAt: at(20) })
            expect(capture.capture({ type: 'heartbeat' })).toBeNull()
            await save(capture.capture({ type: 'complete' })!)
            expect((await api.query(query)).items[0].activity?.lastEventAt).toBe(at(20))
            jest.setSystemTime(new Date(at(46)))
            const reply = capture.capture({ type: 'message', data: 'new reply after a quiet period' })!
            expect(reply.lastEventAt).toBe(at(46))
            await save(reply)
            const row = (await api.query(query)).items[0]
            expect(row).toMatchObject({
                status: 'running',
                completedAt: null,
                assessment: { state: 'running', endAt: at(46) },
                activity: { lastEventAt: at(46), lastActivityAt: at(46) }
            })
            expect(JSON.stringify(row)).not.toContain('new reply after a quiet period')
            expect((await api.get({ executionId: uuid(12) })).item.assessment).toEqual(row.assessment)
            const summary = await api.summary(query)
            expect(summary.displayStatuses).toMatchObject({ running: 1, suspected_stale: 0 })
            expect(summary.overlap).toMatchObject([{ start: at(20), end: at(30), count: 1 }])
            expect((await api.overview(query)).assistants[0].overlap).toEqual(summary.overlap)
            expect((await api.conversations({ ...query, assistantId: assistant })).items[0].overlap).toEqual(
                summary.overlap
            )
            expect((await api.summary({ ...query, to: at(47), asOf: at(46) })).overlap).toMatchObject([
                { start: at(20), end: at(46), count: 1 }
            ])
            // A changed save time and another execution in the same conversation do not refresh this run.
            jest.setSystemTime(new Date(at(61)))
            await save(reply)
            await save({ ...reply, lastEventAt: at(61) }, uuid(11))
            expect((await api.query(query)).items[0].assessment).toEqual({ state: 'suspected_stale', endAt: at(46) })
            for (const [ownTenant, ownOrg, threadId] of [
                [uuid(99), organization, 'branch-a'],
                [tenant, uuid(99), 'branch-a'],
                [tenant, organization, 'other-thread']
            ]) {
                await runner.query('DELETE FROM chat_run_display_snapshot')
                await save({ ...reply, lastEventAt: at(61) }, uuid(12), ownTenant, ownOrg, threadId)
                expect((await api.query(query)).items[0].assessment?.state).toBe('unverified')
            }
            await runner.query('DELETE FROM chat_run_display_snapshot')
            await save({ ...reply, lastEventAt: undefined })
            expect((await api.query(query)).items[0].assessment?.state).toBe('unverified')
        } finally {
            jest.useRealTimers()
            await runner.query('DELETE FROM chat_run_display_snapshot')
        }
    })
    it('rolls up descendants but excludes sibling, detached, foreign-tenant and foreign-organization receipts', async () => {
        const receipts = [12, 13, 14, 16, 20, 10, 999].map((id) => ({
            id: String(id),
            executionId: uuid(id),
            startedAt: at(id === 12 ? 21 : id === 13 ? 37 : id === 14 ? 40 : 44),
            settledAt: id === 13 ? undefined : at(id === 12 ? 22 : id === 14 ? 40 : 44),
            settled: id !== 13
        }))
        try {
            for (const [executionId, rootId, ownTenant, ownOrg, ancestors] of [
                [12, 12, tenant, organization, [12]],
                [13, 12, tenant, organization, [12, 13]],
                [14, 12, tenant, organization, [12, 14]],
                [16, 12, tenant, uuid(99), [12, 16]],
                [20, 20, tenant, organization, [12, 20]],
                [10, 12, uuid(99), organization, [12, 10]]
            ] as const) {
                await runner.query('INSERT INTO observation_control_fixture VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [
                    uuid(800 + executionId),
                    ownTenant,
                    ownOrg,
                    uuid(executionId),
                    uuid(rootId),
                    at(20),
                    JSON.stringify(ancestors.map(uuid)),
                    JSON.stringify(executionId === 12 ? receipts : [])
                ])
            }
            // A root-only read must still include admitted child work, without exposing unrelated receipt contents.
            const root = (await api.query({ ...input, search: 'Task 12' })).items[0]
            expect(root.activity).toMatchObject({
                lastToolStartedAt: at(40),
                lastToolCompletedAt: at(40)
            })
            const child = (await api.get({ executionId: uuid(13) })).item
            expect(child.activity).toMatchObject({
                lastToolStartedAt: at(37),
                lastToolCompletedAt: null
            })
            const sibling = (await api.get({ executionId: uuid(14) })).item
            expect(sibling.activity).toMatchObject({
                lastToolStartedAt: at(40),
                lastToolCompletedAt: at(40)
            })
        } finally {
            await runner.query('DELETE FROM observation_control_fixture')
        }
    })
    it('expands a shared receipt array once for 2,000 executions and 10,000 receipts', async () => {
        const fixtureId = (expression: string) =>
            `('00000000-0000-4000-8000-' || lpad((${expression})::text, 12, '0'))::uuid`
        try {
            await runner.query(
                `INSERT INTO observation_execution_fixture (id, "tenantId", "organizationId", "xpertId", status, "createdAt")
                SELECT ${fixtureId('n')}, $1, $2, $3, 'running', $4 FROM generate_series(5000,6999) n`,
                [tenant, organization, assistant, at(0)]
            )
            await runner.query(
                `INSERT INTO observation_control_fixture
                SELECT ${fixtureId('n + 10000')}, $1, $2, ${fixtureId('n')}, $3::uuid, $4,
                    CASE WHEN n = 5000 THEN jsonb_build_array($3::uuid::text)
                        ELSE jsonb_build_array($3::uuid::text, ${fixtureId('n')}::text) END, '[]'::jsonb
                FROM generate_series(5000,6999) n`,
                [tenant, organization, uuid(5000), at(0)]
            )
            await runner.query(
                `UPDATE observation_control_fixture SET work = (
                SELECT jsonb_agg(jsonb_build_object('id', n::text, 'executionId', ${fixtureId('5000 + (n - 1) / 5')},
                    'startedAt', $1::text, 'settledAt', $2::text, 'settled', true)) FROM generate_series(1,10000) n
                ) WHERE "executionId" = $3`,
                [at(21), at(22), uuid(5000)]
            )
            await runner.query('ANALYZE observation_control_fixture')
            await runner.query('ANALYZE observation_execution_fixture')
            const selected = selectObservations(
                observationBase(runner.manager.getRepository(XpertAgentExecution), {
                    tenantId: tenant,
                    organizationId: organization
                })
            )
                .andWhere('e.id >= :first AND e.id <= :last', { first: uuid(5000), last: uuid(6999) })
                .orderBy('e.id', 'ASC')
            const query = selectObservationActivity(selected.clone().limit(2000))
            const rows = await query.getRawMany<{
                id: string
                activity: { receipts: { lastToolCompletedAt: string } }
            }>()
            expect(rows).toHaveLength(2000)
            expect(rows.every((row, index) => row.id === uuid(5000 + index))).toBe(true)
            expect(rows.every((row) => row.activity.receipts.lastToolCompletedAt === at(22))).toBe(true)
            const page = await selectObservationActivity(selected.clone().offset(1990).limit(10)).getRawMany<{
                id: string
                activity: { receipts: { lastToolCompletedAt: string } }
            }>()
            expect(page.map((row) => row.id)).toEqual(rows.slice(1990).map((row) => row.id))
            const [sql, parameters] = query.getQueryAndParameters()
            type Plan = { 'Function Name'?: string; 'Actual Loops'?: number; 'Actual Rows'?: number; Plans?: Plan[] }
            const plans: Array<{ 'QUERY PLAN': Array<{ Plan: Plan; 'Execution Time': number }> }> = await runner.query(
                `EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`,
                parameters
            )
            const expanded: Plan[] = [],
                recordScans: Plan[] = []
            const visit = (plan: Plan) => {
                if (plan['Function Name'] === 'jsonb_array_elements') expanded.push(plan)
                if (plan['CTE Name'] === 'observation_records') recordScans.push(plan)
                plan.Plans?.forEach(visit)
            }
            visit(plans[0]['QUERY PLAN'][0].Plan)
            expect(recordScans.length).toBeGreaterThan(0)
            expect(recordScans.every((scan) => scan['Actual Loops'] === 1)).toBe(true)
            expect(expanded).toHaveLength(1)
            expect(expanded[0]).toMatchObject({ 'Actual Loops': 1, 'Actual Rows': 10000 })
            console.info(
                'Shared receipt query (2,000 executions / 10,000 receipts):',
                plans[0]['QUERY PLAN'][0]['Execution Time'],
                'ms; receipt expansions:',
                expanded[0]['Actual Loops']
            )
        } finally {
            await runner.query(
                'DELETE FROM observation_control_fixture WHERE "executionId" >= $1 AND "executionId" <= $2',
                [uuid(5000), uuid(6999)]
            )
            await runner.query('DELETE FROM observation_execution_fixture WHERE id >= $1 AND id <= $2', [
                uuid(5000),
                uuid(6999)
            ])
        }
    }, 15000)
    it('bounds anomaly rules and applies exact source/workspace filters', async () => {
        const result = await api.findAnomalies({ query: input, rule: 'failed', limit: 1 })
        expect(result.total).toBe(1)
        expect(result.items[0].id).toBe(uuid(11))
        expect((await api.query({ ...input, source: 'web', workspaceId: workspace })).total).toBe(7)
        expect((await api.query({ ...input, source: 'api' })).total).toBe(0)
        expect((await api.get({ executionId: uuid(21) })).item.assistantName).toBeNull()
        expect((await api.query({ ...input, search: 'Removed assistant' })).total).toBe(0)
        expect((await api.workspaces({ page: 1, search: 'Workspace' })).items).toEqual([
            { id: workspace, name: 'Workspace A' }
        ])
    })
})
