import { DataSource, EntitySchema } from 'typeorm'
import { Test } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import { AnalyticsProviderRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { AnalyticsDefinition } from './analytics-definition.entity'
import { AnalyticsDefinitionService } from './analytics-definition.service'
import { AnalyticsDefinitionSharingService, definitionSharingRevision } from './analytics-definition-sharing.service'

// Opt-in against a disposable database only. No production schema or customer data is used.
const databaseUrl = process.env.ANALYTICS_SHARING_TEST_URL
const suite = databaseUrl ? describe : describe.skip
suite('Definition sharing PostgreSQL atomicity', () => {
    let db: DataSource, service: AnalyticsDefinitionSharingService
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const authorize = jest.fn()
    const tableName = `sharing_test_${randomUUID().replaceAll('-', '')}`
    beforeAll(async () => {
        db = await new DataSource({
            type: 'postgres',
            url: databaseUrl,
            synchronize: false,
            extra: { max: 2 },
            entities: [
                new EntitySchema<AnalyticsDefinition>({
                    name: 'SharingTestDefinition',
                    target: AnalyticsDefinition,
                    tableName,
                    columns: {
                        id: { type: 'uuid', primary: true },
                        tenantId: { type: 'uuid' },
                        organizationId: { type: 'uuid' },
                        userId: { type: 'uuid' },
                        name: { type: 'varchar' },
                        providerId: { type: 'varchar' },
                        visibility: { type: 'varchar' },
                        status: { type: 'varchar' },
                        currentVersionId: { type: 'uuid' },
                        updatedAt: { type: 'timestamp', updateDate: true }
                    }
                })
            ]
        }).initialize()
        await db.synchronize()
        const module = await Test.createTestingModule({
            providers: [
                AnalyticsDefinitionSharingService,
                { provide: AnalyticsDefinitionService, useValue: { authorize } },
                {
                    provide: AnalyticsProviderRegistry,
                    useValue: { list: () => [{ descriptor: { id: 'file.table', sourceKinds: ['definition'] } }] }
                },
                { provide: DataSource, useValue: db }
            ]
        }).compile()
        service = module.get(AnalyticsDefinitionSharingService)
    })
    beforeEach(() => {
        authorize.mockReset().mockResolvedValue(actor)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(undefined)
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => {
        if (db?.isInitialized) {
            const runner = db.createQueryRunner()
            try {
                await runner.dropTable(tableName, true)
            } finally {
                await runner.release()
                await db.destroy()
            }
        }
    })
    async function fixtures() {
        return db.getRepository(AnalyticsDefinition).save(
            [0, 1].map((index) =>
                Object.assign(new AnalyticsDefinition(), {
                    id: randomUUID(),
                    ...actor,
                    name: `Data ${index}`,
                    providerId: 'file.table',
                    visibility: 'private',
                    status: 'active',
                    currentVersionId: randomUUID(),
                    updatedAt: new Date()
                })
            )
        )
    }
    const consent = (rows: AnalyticsDefinition[]) => ({
        confirmed: true as const,
        definitions: rows.map((row) => ({ definitionId: row.id, revision: definitionSharingRevision(row) }))
    })

    it('does not retain a connection while awaiting authorization, and competing grants require fresh consent', async () => {
        const rows = await fixtures(),
            input = consent(rows)
        let release: () => void
        const pending = new Promise<void>((resolve) => {
            release = resolve
        })
        authorize.mockImplementationOnce(async () => {
            await pending
            return actor
        })
        const grant = service.authorizeOrganization(actor, input)
        expect(await db.query('SELECT 1 AS ready')).toEqual([{ ready: 1 }])
        release!()
        await grant
        await expect(service.authorizeOrganization(actor, input)).rejects.toThrow()
        const fresh = await fixtures(),
            sameConsent = consent(fresh)
        const results = await Promise.allSettled([
            service.authorizeOrganization(actor, sameConsent),
            service.authorizeOrganization(actor, sameConsent)
        ])
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
        const saved = await db.getRepository(AnalyticsDefinition).findBy({ userId: actor.userId })
        expect(saved.every((row) => row.visibility === 'organization')).toBe(true)
    })

    it('a stale or non-owned member leaves the whole batch private', async () => {
        const rows = await fixtures(),
            input = consent(rows)
        await db.getRepository(AnalyticsDefinition).update(rows[1].id, { currentVersionId: randomUUID() })
        await expect(service.authorizeOrganization(actor, input)).rejects.toThrow()
        for (const row of rows)
            expect((await db.getRepository(AnalyticsDefinition).findOneByOrFail({ id: row.id })).visibility).toBe(
                'private'
            )
        await db.getRepository(AnalyticsDefinition).update(rows[1].id, { userId: randomUUID() })
        await expect(service.authorizeOrganization(actor, input)).rejects.toThrow()
        expect((await db.getRepository(AnalyticsDefinition).findOneByOrFail({ id: rows[0].id })).visibility).toBe(
            'private'
        )
    })
})
