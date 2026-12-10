import type { QueryRunner } from 'typeorm'
import type { ExecutionObservabilityApi } from '@xpert-ai/plugin-sdk'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tenant = uuid(1),
    organization = uuid(2),
    assistant = uuid(9400)
const at = (minute: number) => new Date(Date.parse('2026-10-26T02:00:00Z') + minute * 60000).toISOString()
const query = { from: at(0), to: at(45), asOf: at(45), assistantId: assistant, pageSize: 100 }

export function checkpointObservationCases(context: () => { runner: QueryRunner; api: ExecutionObservabilityApi }) {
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
                'INSERT INTO observation_assistant_fixture (id,"tenantId","organizationId",name) VALUES ($1,$2,$3,$4)',
                [assistant, tenant, organization, 'Checkpoint assistant']
            )
            await work(runner, api)
        } finally {
            jest.useRealTimers()
            await runner.rollbackTransaction()
        }
    }
    const execution = async (
        runner: QueryRunner,
        id: number,
        start: number,
        thread = `checkpoint-${id}`,
        status = 'running'
    ) => {
        await runner.query(
            `INSERT INTO observation_execution_fixture
            (id,"tenantId","organizationId","xpertId","threadId",status,"createdAt",category)
            VALUES ($1,$2,$3,$4,$5,$6,$7,'agent')`,
            [uuid(id), tenant, organization, assistant, thread, status, at(start)]
        )
        await runner.query(
            `INSERT INTO chat_message (id,"tenantId","organizationId","executionId",role,"createdInThreadId",content)
            VALUES ($1,$2,$3,$4,'ai',$5,'""')`,
            [uuid(id + 1000), tenant, organization, uuid(id), thread]
        )
    }
    const checkpoint = (
        runner: QueryRunner,
        id: number,
        thread: string,
        time: number,
        org = organization,
        ownTenant = tenant,
        ns = ''
    ) =>
        runner.query(`INSERT INTO copilot_checkpoint VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
            uuid(id),
            ownTenant,
            org,
            thread,
            ns,
            `cp-${id}`,
            at(time)
        ])
    const write = (
        runner: QueryRunner,
        id: number,
        cp: number,
        thread: string,
        time: number,
        channel = 'messages',
        org = organization,
        ownTenant = tenant,
        ns = ''
    ) =>
        runner.query(`INSERT INTO copilot_checkpoint_writes VALUES ($1,$2,$3,$4,$5,$6,'json',$7,$8,$8)`, [
            uuid(id),
            ownTenant,
            org,
            thread,
            ns,
            `cp-${cp}`,
            channel,
            at(time)
        ])

    it('uses owned graph writes only as activity evidence and reassesses new replies', async () =>
        fixture(async (runner, api) => {
            await execution(runner, 9401, 0)
            await checkpoint(runner, 9410, 'checkpoint-9401', 1)
            await write(runner, 9420, 9410, 'checkpoint-9401', 10)
            expect((await api.get({ executionId: uuid(9401) })).item).toMatchObject({
                status: 'running',
                completedAt: null,
                activity: {
                    lastActivityAt: at(10),
                    lastEventAt: null,
                    lastToolStartedAt: null,
                    lastToolCompletedAt: null
                },
                assessment: { state: 'suspected_stale', endAt: at(10) }
            })
            await runner.query('UPDATE copilot_checkpoint_writes SET "updatedAt"=$1 WHERE id=$2', [at(44), uuid(9420)])
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBe(at(10))
            await write(runner, 9421, 9410, 'checkpoint-9401', 44)
            const active = (await api.query(query)).items[0]
            expect(active.assessment).toEqual({ state: 'running', endAt: at(45) })
            expect((await api.overview(query)).summary.overlap).toMatchObject([{ start: at(0), end: at(45), count: 1 }])
            expect(active.status).toBe('running')
        }))

    it('accepts delayed checkpoint persistence while rejecting checkpoints outside the owner window', async () =>
        fixture(async (runner, api) => {
            await execution(runner, 9401, 0)
            await checkpoint(runner, 9410, 'checkpoint-9401', 11)
            await write(runner, 9420, 9410, 'checkpoint-9401', 10, '__error__')
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBe(at(10))
            await checkpoint(runner, 9411, 'checkpoint-9401', 46)
            await write(runner, 9421, 9411, 'checkpoint-9401', 44)
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBe(at(10))
            await execution(runner, 9402, 20, 'checkpoint-9401', 'success')
            await checkpoint(runner, 9412, 'checkpoint-9401', 21)
            await write(runner, 9422, 9412, 'checkpoint-9401', 19)
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBe(at(10))
        }))

    it('rejects simultaneous starts and considers only observed unfinished roots as conflicts', async () =>
        fixture(async (runner, api) => {
            await execution(runner, 9401, 0)
            await checkpoint(runner, 9410, 'checkpoint-9401', 1)
            await write(runner, 9420, 9410, 'checkpoint-9401', 10)
            await execution(runner, 9402, 0, 'checkpoint-9401', 'success')
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBeNull()
            await runner.query('UPDATE observation_execution_fixture SET status=$1,"createdAt"=$2 WHERE id=$3', [
                'running',
                at(46),
                uuid(9402)
            ])
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBe(at(10))
            await runner.query('UPDATE observation_execution_fixture SET "createdAt"=$1 WHERE id=$2', [
                at(20),
                uuid(9402)
            ])
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBeNull()
            await runner.query('UPDATE observation_execution_fixture SET "completedAt"=$1 WHERE id=$2', [
                at(21),
                uuid(9402)
            ])
            await write(runner, 9421, 9410, 'checkpoint-9401', 25)
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBe(at(10))
        }))

    it('keeps executions when checkpoint evidence is missing and falls back only to remaining evidence', async () =>
        fixture(async (runner, api) => {
            await execution(runner, 9401, 0)
            await checkpoint(runner, 9410, 'checkpoint-9401', 1)
            await write(runner, 9420, 9410, 'checkpoint-9401', 10)
            const window = { ...query, from: at(5), to: at(15) }
            expect((await api.query(window)).total).toBe(1)
            await runner.query('DELETE FROM copilot_checkpoint WHERE id=$1', [uuid(9410)])
            expect((await api.get({ executionId: uuid(9401) })).item).toMatchObject({
                status: 'running',
                completedAt: null,
                activity: { lastActivityAt: null },
                assessment: { state: 'unverified', endAt: null }
            })
            expect((await api.query(window)).total).toBe(0)
            await runner.query('DELETE FROM copilot_checkpoint_writes WHERE id=$1', [uuid(9420)])
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBeNull()
            await runner.query('UPDATE chat_message SET content=$1 WHERE "executionId"=$2', [
                JSON.stringify([{ type: 'text', created_date: at(8) }]),
                uuid(9401)
            ])
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBe(at(8))
            expect((await api.query(window)).total).toBe(1)
        }))

    it('rejects foreign scopes, inherited checkpoints, other namespaces and ambiguous roots', async () =>
        fixture(async (runner, api) => {
            await execution(runner, 9401, 0)
            await checkpoint(runner, 9410, 'checkpoint-9401', 1)
            await write(runner, 9420, 9410, 'checkpoint-9401', 10, '__error__')
            for (const [id, org, ownTenant, ns, time] of [
                [9411, uuid(99), tenant, '', 2],
                [9412, organization, uuid(99), '', 2],
                [9413, organization, tenant, 'child', 2],
                [9414, organization, tenant, '', -1]
            ] as const) {
                await checkpoint(runner, id, 'checkpoint-9401', time, org, ownTenant, ns)
                await write(runner, id + 20, id, 'checkpoint-9401', 44, 'messages', org, ownTenant, ns)
            }
            await write(runner, 9435, 9410, 'checkpoint-9401', 44, 'title')
            await write(runner, 9436, 9410, 'checkpoint-9401', 46)
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBe(at(10))
            await execution(runner, 9402, 20, 'checkpoint-9401', 'success')
            await write(runner, 9437, 9410, 'checkpoint-9401', 25)
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBe(at(10))
            await runner.query('UPDATE observation_execution_fixture SET status=$1 WHERE id=$2', [
                'running',
                uuid(9402)
            ])
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBeNull()
            await runner.query('DELETE FROM observation_execution_fixture WHERE id=$1', [uuid(9402)])
            await runner.query('UPDATE chat_message SET "createdInThreadId"=NULL WHERE "executionId"=$1', [uuid(9401)])
            expect((await api.get({ executionId: uuid(9401) })).item.activity.lastActivityAt).toBeNull()
        }))

    it('filters evidence before pages, groups, counts, conversations and usage while retaining recent unknown points', async () =>
        fixture(async (runner, api) => {
            for (const [id, start] of [
                [9401, -100],
                [9402, -100],
                [9403, -100],
                [9404, 5]
            ] as const)
                await execution(runner, id, start)
            await checkpoint(runner, 9412, 'checkpoint-9402', -99)
            await write(runner, 9422, 9412, 'checkpoint-9402', -50)
            await checkpoint(runner, 9413, 'checkpoint-9403', -99)
            await write(runner, 9423, 9413, 'checkpoint-9403', 10)
            const page = await api.query({ ...query, pageSize: 1 })
            expect(page.total).toBe(2)
            expect(page.items.map((r) => r.id)).toEqual([uuid(9404)])
            expect((await api.query({ ...query, pageSize: 1, page: 2 })).items.map((r) => r.id)).toEqual([uuid(9403)])
            expect((await api.query({ ...query, pageSize: 1, page: 3 })).items).toEqual([])
            const overview = await api.overview(query),
                summary = await api.summary(query)
            expect(summary.total).toBe(2)
            expect(summary.displayStatuses).toMatchObject({ suspected_stale: 1, unverified: 1 })
            expect(overview.summary.total).toBe(2)
            expect(overview.assistants).toHaveLength(1)
            expect(overview.assistants[0].total).toBe(2)
            expect(overview.summary.overlap).toMatchObject([{ start: at(0), end: at(10), count: 1 }])
            expect((await api.conversations(query)).items.reduce((n, g) => n + g.total, 0)).toBe(2)
            expect(
                (await api.findAnomalies({ query, rule: 'long_running', thresholdMs: 1000, limit: 100 })).total
            ).toBe(2)
            expect((await api.query({ ...query, from: at(11) })).total).toBe(0)
            // New activity makes an old execution relevant again, including the intervening interval.
            await write(runner, 9424, 9412, 'checkpoint-9402', 44)
            expect((await api.query(query)).total).toBe(3)
            expect(
                (await api.query({ ...query, from: at(-110), to: at(-40), asOf: at(-40) })).items.map((r) => r.id)
            ).toEqual(expect.arrayContaining([uuid(9401), uuid(9402), uuid(9403)]))
            expect((await api.get({ executionId: uuid(9401) })).item.assessment.state).toBe('unverified')
        }))
}
