import { observeActivity } from '../../assistant-binding/activity/activity.observation'
import { activityQuery } from '../../assistant-binding/activity/activity.schema'
import { activitySources, type ActivityRow } from '../../assistant-binding/activity/activity.sources'
import type { QueryRunner } from 'typeorm'
import type { ExecutionObservabilityApi } from '@xpert-ai/plugin-sdk'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tenant = uuid(1),
    organization = uuid(2),
    user = uuid(3),
    assistant = uuid(4)
export function observationActivityCenterCases(context: () => { runner: QueryRunner; api: ExecutionObservabilityApi }) {
    it('selects the requested previous attempt without replacing the current control target', async () => {
        const { runner } = context()
        await runner.startTransaction()
        try {
            await runner.query(`CREATE TEMP VIEW xpert_agent_execution AS
                SELECT *, "createdAt" AS "updatedAt" FROM observation_execution_fixture
                WHERE id IN ('${uuid(10)}','${uuid(11)}','${uuid(12)}','${uuid(16)}')`)
            await runner.query(`CREATE TEMP VIEW chat_conversation AS SELECT *,
                '${user}'::uuid AS "createdById", 'private'::text AS purpose, 'branch-a'::text AS "threadId",
                '${assistant}'::uuid AS "xpertId", NULL::uuid AS "projectId", 'busy'::text AS status,
                now() AS "updatedAt", 'History'::text AS title FROM observation_conversation_fixture`)
            await runner.query(`CREATE TEMP VIEW chat_conversation_thread AS SELECT *,
                'paused'::text AS status, now() AS "updatedAt" FROM observation_thread_fixture`)
            const get = (history: boolean, execution: string) =>
                runner.query(activitySources(history, false, true).thread, [tenant, organization, user, execution])
            expect(await get(true, uuid(10))).toMatchObject([{ nativeId: uuid(10), status: 'succeeded' }])
            expect(await get(true, uuid(11))).toMatchObject([{ nativeId: uuid(11), status: 'failed' }])
            expect(await get(false, uuid(10))).toMatchObject([{ nativeId: uuid(12), status: 'paused' }])
            expect(await get(true, uuid(16))).toEqual([])
        } finally {
            await runner.rollbackTransaction()
        }
    })
    it('matches the authorized Activity Center facts and the organization detail without sharing the grant', async () => {
        const { runner, api } = context()
        const scope = { tenantId: tenant, organizationId: organization, userId: user }
        const row: ActivityRow = {
            id: 'branch-a',
            kind: 'thread',
            status: 'busy',
            nativeId: uuid(12),
            execution: uuid(12),
            title: null,
            assistant,
            project: null,
            started: null,
            updated: new Date()
        }
        const access = {
            assistants: new Map([[assistant, { id: assistant, name: 'Test', slug: 'test' }]]),
            family: new Set<string>(),
            projects: new Map<string, string>()
        }
        const paused = { ...row, status: 'paused' }
        const busy = { ...row }
        await observeActivity(
            runner.manager,
            scope,
            [paused, busy],
            access,
            activityQuery.parse({ mode: 'badges' }),
            Date.now()
        )
        expect(paused.observation).toBeUndefined()
        expect(busy.observation?.id).toBe(uuid(12))
        const detail = await api.get({ executionId: uuid(12) })
        const db = runner.manager
        const other = { ...row }
        const denied = { ...row, project: uuid(98) }
        const call = { ...row, kind: 'invocation' as const }
        const sample = Date.parse(detail.observedAt)
        await observeActivity(db, scope, [row, denied, call], access, activityQuery.parse({}), sample)
        const { id, status, activity, assessment } = detail.item
        expect(row.observation).toEqual({ id, status, activity, assessment })
        await observeActivity(db, { ...scope, userId: uuid(99) }, [other], access, activityQuery.parse({}), sample)
        for (const hidden of [other, denied, call]) expect(hidden.observation).toBeUndefined()
    })
}
