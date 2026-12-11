import type { QueryRunner } from 'typeorm'
import type { ExecutionObservabilityApi } from '@xpert-ai/plugin-sdk'
import { XpertAgentExecution } from '../agent-execution.entity'
import { observationBase, selectObservations } from './observation-query'
import { observationActivity, selectObservationActivity } from './observation-activity'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tenant = uuid(1),
    organization = uuid(2),
    assistant = uuid(9500)
const at = (minute: number) => new Date(Date.parse('2026-10-26T02:00:00Z') + minute * 60000).toISOString()
const input = { from: at(0), to: at(45), asOf: at(45), assistantId: assistant, pageSize: 100 }
type Plan = {
    'Node Type'?: string
    'CTE Name'?: string
    'Relation Name'?: string
    'Subplan Name'?: string
    'Actual Loops'?: number
    Plans?: Plan[]
}
const flatten = (plan: Plan): Plan[] => [plan, ...(plan.Plans ?? []).flatMap(flatten)]

export function observationQueryCases(context: () => { runner: QueryRunner; api: ExecutionObservabilityApi }) {
    const fixture = async (work: (runner: QueryRunner, api: ExecutionObservabilityApi) => Promise<void>) => {
        const { runner, api } = context()
        await runner.startTransaction()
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
        try {
            await runner.query(
                `INSERT INTO observation_assistant_fixture (id,"tenantId","organizationId",name)
                VALUES ($1,$2,$3,'Query fixture')`,
                [assistant, tenant, organization]
            )
            await work(runner, api)
        } finally {
            jest.useRealTimers()
            await runner.rollbackTransaction()
        }
    }
    const one = async (runner: QueryRunner) => {
        await runner.query(
            `INSERT INTO observation_execution_fixture
            (id,"tenantId","organizationId","xpertId","threadId",status,"createdAt")
            VALUES ($1,$2,$3,$4,'query-fixture','running',$5)`,
            [uuid(9501), tenant, organization, assistant, at(0)]
        )
        await runner.query(
            `INSERT INTO observation_thread_fixture
            (id,"tenantId","organizationId","threadId","conversationId")
            VALUES ($1,$2,$3,'query-fixture',$4)`,
            [uuid(9502), tenant, organization, uuid(6)]
        )
        await runner.query(
            `INSERT INTO chat_message
            (id,"tenantId","organizationId","executionId",role,content)
            VALUES ($1,$2,$3,$4,'ai',$5)`,
            [uuid(9503), tenant, organization, uuid(9501), JSON.stringify([{ type: 'text', created_date: at(10) }])]
        )
    }
    const evidenceQuery = (sql: string) => sql.startsWith('WITH RECURSIVE') && sql.includes('observation_records')

    it('reuses one activity read for each list, conversation and anomaly request', async () =>
        fixture(async (runner, api) => {
            await one(runner)
            const queries = jest.spyOn(runner, 'query')
            try {
                const list = await api.query(input)
                expect(list.items[0].assessment).toEqual({ state: 'suspected_stale', endAt: at(10) })
                expect(queries.mock.calls.filter(([sql]) => evidenceQuery(sql))).toHaveLength(1)
                queries.mockClear()
                const conversations = await api.conversations(input)
                expect(conversations.total).toBe(1)
                expect(queries.mock.calls.filter(([sql]) => evidenceQuery(sql))).toHaveLength(1)
                queries.mockClear()
                const anomalies = await api.findAnomalies({
                    query: input,
                    rule: 'long_running',
                    thresholdMs: 60000,
                    limit: 10
                })
                expect(anomalies.items[0].activity).toEqual(list.items[0].activity)
                expect(queries.mock.calls.filter(([sql]) => evidenceQuery(sql))).toHaveLength(1)
            } finally {
                queries.mockRestore()
            }
        }))

    it.each(['query', 'anomalies'] as const)(
        'keeps the prepared snapshot when storage changes before the %s read',
        async (operation) =>
            fixture(async (runner, api) => {
                await one(runner)
                const execute = runner.query.bind(runner)
                let evidenceReads = 0
                const queries = jest
                    .spyOn(runner, 'query')
                    .mockImplementation(async (sql, parameters, structured?: boolean) => {
                        const result = await execute(sql, parameters, structured)
                        if (evidenceQuery(sql)) {
                            evidenceReads++
                            await execute(
                                `UPDATE pg_temp.observation_execution_fixture SET status='success',"completedAt"=$1 WHERE id=$2`,
                                [at(44), uuid(9501)]
                            )
                            await execute(`UPDATE pg_temp.chat_message SET content=$1 WHERE id=$2`, [
                                JSON.stringify([{ type: 'text', created_date: at(44) }]),
                                uuid(9503)
                            ])
                        }
                        return result
                    })
                try {
                    const page =
                        operation === 'query'
                            ? await api.query(input)
                            : await api.findAnomalies({
                                  query: input,
                                  rule: 'long_running',
                                  thresholdMs: 60000,
                                  limit: 10
                              })
                    expect(evidenceReads).toBe(1)
                    expect(page.items[0]).toMatchObject({
                        status: 'running',
                        completedAt: null,
                        endKnown: false,
                        activity: { lastActivityAt: at(10) },
                        assessment: { state: 'suspected_stale', endAt: at(10) }
                    })
                } finally {
                    queries.mockRestore()
                }
                expect((await api.query(input)).items[0]).toMatchObject({
                    status: 'success',
                    completedAt: at(44),
                    activity: { lastActivityAt: at(44) },
                    assessment: { state: 'success', endAt: at(44) }
                })
            })
    )

    it(
        'batches ownership checks for 200 trees, 10,000 message parts and 10,000 checkpoints',
        async () =>
            fixture(async (runner) => {
                const id = (expression: string) =>
                    `('00000000-0000-4000-8000-' || lpad((${expression})::text,12,'0'))::uuid`
                await runner.query(
                    `INSERT INTO observation_execution_fixture
            (id,"tenantId","organizationId","xpertId","parentId","threadId",status,"createdAt")
            SELECT ${id('20000+n')},$1,$2,$3,CASE WHEN n%10=0 THEN NULL ELSE ${id('20000+n/10*10')} END,
                'batch-'||(n/10)::text,'running',$4 FROM generate_series(0,1999) n`,
                    [tenant, organization, assistant, at(0)]
                )
                await runner.query(
                    `INSERT INTO observation_execution_fixture
            (id,"tenantId","organizationId","threadId",status,"createdAt","completedAt")
            SELECT ${id('30000+n')},$1,$2,'batch-'||(n/20)::text,'success',
                $3::timestamptz - ((n%20+1)*interval '1 minute'),$3::timestamptz
            FROM generate_series(0,3999) n`,
                    [tenant, organization, at(0)]
                )
                await runner.query(
                    `INSERT INTO observation_execution_fixture
            (id,"tenantId","organizationId","threadId",status,"createdAt","completedAt")
            SELECT ${id('40000+n')},$1,$2,'batch-'||n::text,'success',$3,$4 FROM generate_series(0,199) n`,
                    [tenant, organization, at(30), at(31)]
                )
                await runner.query(
                    `INSERT INTO chat_message
            (id,"tenantId","organizationId","executionId","createdInThreadId",role,content)
            SELECT ${id('50000+r')},$1,$2,${id('20000+r*10')},'batch-'||r::text,'ai',
                (SELECT json_agg(json_build_object('type','text','text',repeat('fixture ',30),
                    'created_date',CASE WHEN n%10 IN (0,1,2) THEN $4::text ELSE $3::text END,
                    'executionId',CASE WHEN n%10=0 THEN ${id('20000+((r+1)%200)*10')} ELSE ${id('20001+r*10')} END,
                    'runId',CASE WHEN n%10=1 THEN ${id('20000+((r+1)%200)*10')} ELSE ${id('20002+r*10')} END,
                    'data',json_build_object('executionId',CASE WHEN n%10=2 THEN ${id('20000+((r+1)%200)*10')} ELSE ${id('20003+r*10')} END)))
                FROM generate_series(1,50) n)
            FROM generate_series(0,199) r`,
                    [tenant, organization, at(20), at(44)]
                )
                await runner.query(
                    `INSERT INTO copilot_checkpoint
            SELECT ${id('60000+n')},$1,$2,'batch-'||(n/50)::text,'','cp-'||n::text,
                CASE WHEN n%50=49 THEN $4::timestamptz ELSE $3::timestamptz END
            FROM generate_series(0,9999) n`,
                    [tenant, organization, at(1), at(31)]
                )
                await runner.query(
                    `INSERT INTO copilot_checkpoint_writes
            SELECT ${id('80000+n')},$1,$2,'batch-'||(n/50)::text,'','cp-'||n::text,'json','messages',
                CASE WHEN n%50=49 THEN $4::timestamptz WHEN n%50=48 THEN $5::timestamptz ELSE $3::timestamptz END,$3
            FROM generate_series(0,9999) n`,
                    [tenant, organization, at(15), at(29), at(31)]
                )
                for (const table of [
                    'observation_execution_fixture',
                    'chat_message',
                    'copilot_checkpoint',
                    'copilot_checkpoint_writes'
                ])
                    await runner.query(`ANALYZE pg_temp.${table}`)
                const qb = selectObservationActivity(
                    selectObservations(
                        observationBase(runner.manager.getRepository(XpertAgentExecution), {
                            tenantId: tenant,
                            organizationId: organization,
                            userId: uuid(3),
                            restricted: false
                        })
                    ).andWhere('e.id >= :first AND e.id <= :last AND e.parentId IS NULL', {
                        first: uuid(20000),
                        last: uuid(21999)
                    })
                )
                const rows = await qb.getRawMany<{ id: string; activity: { stored: { lastCheckpointAt: string } } }>()
                expect(rows).toHaveLength(200)
                expect(rows.every((row) => observationActivity(row.activity).lastActivityAt === at(20))).toBe(true)
                expect(
                    rows.every((row) => new Date(row.activity.stored.lastCheckpointAt).toISOString() === at(15))
                ).toBe(true)
                const [sql, parameters] = qb.getQueryAndParameters()
                const plans: Array<{ 'QUERY PLAN': Array<{ Plan: Plan; 'Execution Time': number }> }> =
                    await runner.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, parameters)
                const nodes = flatten(plans[0]['QUERY PLAN'][0].Plan)
                const members = nodes.filter(
                    (node) => node['Node Type'] === 'CTE Scan' && node['CTE Name'] === 'observation_members'
                )
                expect(members.length).toBeGreaterThan(0)
                expect(members.every((node) => node['Actual Loops'] <= 1)).toBe(true)
                const history = nodes.find((node) => node['Subplan Name'] === 'CTE observation_checkpoint_root_history')
                expect(history).toBeDefined()
                const executionScans = flatten(history).filter(
                    (node) => node['Relation Name'] === 'observation_execution_fixture'
                )
                expect(executionScans.length).toBeGreaterThan(0)
                expect(executionScans.every((node) => node['Actual Loops'] <= 1)).toBe(true)
                console.info(
                    'Batched ownership query (200 trees / 10,000 parts / 10,000 checkpoints):',
                    plans[0]['QUERY PLAN'][0]['Execution Time'],
                    'ms'
                )
            }),
        30000
    )
}
