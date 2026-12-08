import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DataSource } from 'typeorm'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { XpertProject } from '../../../entities/project.entity'
import { ProjectPipelineOperationEntity, ProjectPipelineRoundEntity } from '../../persistence/pipeline.entity'
import { ProjectPipelineOperationStore } from '../pipeline-operation.store'
import { ProjectPipelineSchemaService } from '../../persistence/pipeline-schema.service'

export function observationStoreCases(
    fixture: () => {
        db: DataSource
        store: ProjectPipelineOperationStore
        context: ProjectPipelineContext
        reserve: () => Promise<ProjectPipelineOperationEntity>
    }
) {
    it('skips a busy Project without waiting for its row lock or consuming dispatch rights', async () => {
        const { db, store, context, reserve } = fixture()
        const operation = await reserve()
        const lock = db.createQueryRunner()
        await lock.startTransaction()
        try {
            await lock.manager.findOneOrFail(XpertProject, {
                where: { id: context.projectId },
                lock: { mode: 'pessimistic_write' }
            })
            // The lock remains held until claim returns; a waiting implementation hits lock_timeout.
            expect(await store.claim(context, operation.id, randomUUID())).toBeNull()
            expect(
                await db.getRepository(ProjectPipelineOperationEntity).findOneByOrFail({ id: operation.id })
            ).toMatchObject({ state: 'queued', leaseFence: 0 })
        } finally {
            await lock.rollbackTransaction()
            await lock.release()
        }
        expect((await store.claim(context, operation.id, randomUUID()))?.mode).toBe('execute')
    })

    it('admits only one observer per Project across store instances and preserves cancellation', async () => {
        const { db, store, context, reserve } = fixture()
        const first = await reserve(),
            repo = db.getRepository(ProjectPipelineOperationEntity)
        await repo.update(first.id, { state: 'unknown', receipt: { status: 'unknown' } })
        const secondId = randomUUID()
        const second = await repo.save({
            ...first,
            id: secondId,
            context: {
                ...first.context,
                work: { ...first.context.work, operationId: secondId },
                idempotencyKey: secondId
            },
            attempt: 2,
            state: 'unknown',
            receipt: { status: 'unknown' }
        })
        const other = new ProjectPipelineOperationStore(repo)
        const claims = await Promise.all([
            store.claim(context, first.id, randomUUID()),
            other.claim(context, second.id, randomUUID())
        ])
        expect(claims.filter(Boolean)).toHaveLength(1)
        const waiting = claims[0] ? second : first
        // Retry after the competing SQL transaction committed: the persisted lease still excludes it.
        expect(await other.claim(context, waiting.id, randomUUID())).toBeNull()
        await repo.update(waiting.id, { cancelRequestedAt: new Date(), nextCheckAt: new Date(0) })
        expect((await other.claim(context, waiting.id, randomUUID()))?.mode).toBe('cancel')
    })

    it('does not defer a cancellation requested while an observation was running', async () => {
        const { db, store, context, reserve } = fixture()
        const row = await reserve(),
            repo = db.getRepository(ProjectPipelineOperationEntity),
            owner = randomUUID()
        const receipt = { status: 'unknown' as const, receiptKey: row.id }
        await repo.update(row.id, { state: 'unknown', receipt, unchangedObservations: 12 })
        const claim = await store.claim(context, row.id, owner)
        await repo.update(row.id, { cancelRequestedAt: new Date(), nextCheckAt: new Date(0) })
        await store.settle(context, row.id, owner, claim!.fence, { receipt }, async () => undefined)
        expect((await store.claim(context, row.id, owner))?.mode).toBe('cancel')
    })

    it('upgrades existing operations idempotently and refuses startup without the backoff column', async () => {
        const { db, reserve } = fixture()
        const row = await reserve(),
            guard = new ProjectPipelineSchemaService(db)
        await guard.onModuleInit()
        await db.query('ALTER TABLE xpert_project_pipeline_operation DROP COLUMN "unchangedObservations"')
        await expect(guard.onModuleInit()).rejects.toThrow('pipeline_operation_unchangedObservations')
        const migration = readFileSync(
            join(__dirname, '../../migrations/20261207010000-observation-backoff.sql'),
            'utf8'
        )
        await db.query(migration)
        await db.query(migration)
        expect(
            await db.query(
                readFileSync(join(__dirname, '../../migrations/checks/20261207010000-observation-backoff.sql'), 'utf8')
            )
        ).toEqual([])
        await guard.onModuleInit()
        expect(await db.getRepository(ProjectPipelineOperationEntity).findOneByOrFail({ id: row.id })).toMatchObject({
            state: 'queued',
            context: row.context,
            unchangedObservations: 0
        })
    })

    it('persists backoff for superseded unknown effects and never grants execute again', async () => {
        const { db, store, context, reserve } = fixture()
        const row = await reserve(),
            repo = db.getRepository(ProjectPipelineOperationEntity),
            owner = randomUUID()
        await repo.update(row.id, { state: 'unknown', receipt: { status: 'unknown', receiptKey: row.id } })
        await db.getRepository(ProjectPipelineRoundEntity).update(row.roundId, { state: 'superseded' })
        for (let counter = 1; counter <= 3; counter++) {
            await repo.update(row.id, { nextCheckAt: new Date(0) })
            const restartedStore = new ProjectPipelineOperationStore(repo)
            const claim = await restartedStore.claim(context, row.id, owner)
            expect(claim?.mode).toBe('inspect')
            const before = Date.now()
            expect(
                await restartedStore.settle(
                    context,
                    row.id,
                    owner,
                    claim!.fence,
                    { receipt: { status: 'unknown' } },
                    async () => {
                        throw new Error('old generation must not advance')
                    }
                )
            ).toEqual({ status: 'superseded' })
            const saved = await repo.findOneByOrFail({ id: row.id })
            expect(saved).toMatchObject({
                state: 'unknown',
                unchangedObservations: counter,
                receipt: { receiptKey: row.id }
            })
            expect(saved.nextCheckAt.getTime() - before).toBeGreaterThanOrEqual(5_000 * 2 ** counter * 0.8 - 100)
            expect(await store.claim(context, row.id, owner)).toBeNull()
        }
    })

    it('ends obsolete acceptance while preserving an immutable successful receipt', async () => {
        const { db, store, context, reserve } = fixture()
        const row = await reserve(),
            repo = db.getRepository(ProjectPipelineOperationEntity),
            owner = randomUUID()
        const receipt = { status: 'succeeded' as const, receiptKey: row.id, outputs: {} }
        await repo.update(row.id, { state: 'succeeded', receipt, unchangedObservations: 12 })
        const claim = await store.claim(context, row.id, owner)
        await store.settle(
            context,
            row.id,
            owner,
            claim!.fence,
            { receipt, completion: { status: 'rejected', code: 'SUBJECT_SUPERSEDED' } },
            async () => undefined
        )
        expect(await repo.findOneByOrFail({ id: row.id })).toMatchObject({
            state: 'rejected',
            receipt,
            unchangedObservations: 0
        })
        await repo.update(row.id, { nextCheckAt: new Date(0) })
        expect(await store.claim(context, row.id, owner)).toBeNull()
    })
}
