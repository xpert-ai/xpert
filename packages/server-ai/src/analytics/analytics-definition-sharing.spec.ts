import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { AnalyticsProviderRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { AnalyticsDefinition } from './analytics-definition.entity'
import { AnalyticsDefinitionService } from './analytics-definition.service'
import { AnalyticsDefinitionSharingService, definitionSharingRevision } from './analytics-definition-sharing.service'

describe('Definition sharing consent', () => {
    const actor = { userId: randomUUID(), tenantId: randomUUID(), organizationId: randomUUID() }
    let service: AnalyticsDefinitionSharingService
    let rows: AnalyticsDefinition[]
    const authorize = jest.fn(),
        version = jest.fn(),
        saved = jest.fn(),
        transaction = jest.fn(),
        providers = jest.fn()
    beforeEach(async () => {
        jest.resetAllMocks()
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(undefined)
        rows = [0, 1].map((index) =>
            Object.assign(new AnalyticsDefinition(), {
                id: randomUUID(),
                ...actor,
                name: `Data ${index}`,
                providerId: 'file.table',
                currentVersionId: randomUUID(),
                visibility: 'private',
                status: 'active',
                updatedAt: new Date()
            })
        )
        authorize.mockImplementation(async (input) => {
            if (JSON.stringify(input) !== JSON.stringify(actor)) throw Error('actor mismatch')
            return actor
        })
        version.mockImplementation(async (id, versionId) => {
            const definition = rows.find((row) => row.id === id && row.currentVersionId === versionId)
            if (!definition) throw Error('version unavailable')
            return { definition }
        })
        providers.mockReturnValue([{ descriptor: { id: 'file.table', sourceKinds: ['definition'] } }])
        transaction.mockImplementation(async (callback) =>
            callback({
                findOne: async (_entity, options) => {
                    expect(options.lock).toEqual({ mode: 'pessimistic_write' })
                    const row = rows.find((row) =>
                        Object.entries(options.where).every(([key, value]) => Reflect.get(row, key) === value)
                    )
                    return row ? Object.assign(new AnalyticsDefinition(), row) : null
                },
                save: saved
            })
        )
        const module = await Test.createTestingModule({
            providers: [
                AnalyticsDefinitionSharingService,
                { provide: AnalyticsDefinitionService, useValue: { authorize, version } },
                { provide: AnalyticsProviderRegistry, useValue: { list: providers } },
                { provide: DataSource, useValue: { transaction } }
            ]
        }).compile()
        service = module.get(AnalyticsDefinitionSharingService)
    })
    afterEach(() => jest.restoreAllMocks())
    const consent = (rows: AnalyticsDefinition[]) => ({
        confirmed: true as const,
        definitions: rows.map((row) => ({ definitionId: row.id, revision: definitionSharingRevision(row) }))
    })

    it('deduplicates exact references, exposes names but no definition contents, and never writes during inspection', async () => {
        const ref = { definitionId: rows[0].id, versionId: rows[0].currentVersionId!, providerId: 'file.table' }
        const result = await service.inspect(actor, [ref, ref])
        expect(result).toHaveLength(1)
        expect(result[0]).toMatchObject({ name: 'Data 0', canShare: true, visibility: 'private' })
        expect(transaction).not.toHaveBeenCalled()
        await expect(service.inspect(actor, [{ ...ref, providerId: 'wrong' }])).rejects.toThrow()
        await expect(service.inspect({ ...actor, organizationId: randomUUID() }, [ref])).rejects.toThrow()
    })
    it('requires consent, authoring permission, and bounded distinct definitions before any writes', async () => {
        await expect(
            service.authorizeOrganization(actor, { ...consent(rows), confirmed: false as true })
        ).rejects.toThrow()
        await expect(service.authorizeOrganization(actor, consent([rows[0], rows[0]]))).rejects.toThrow()
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        await expect(service.authorizeOrganization(actor, consent(rows))).rejects.toThrow()
        expect(transaction).not.toHaveBeenCalled()
    })
    it('changes only visibility and keeps exact version identities', async () => {
        await service.authorizeOrganization(actor, consent(rows))
        expect(saved).toHaveBeenCalledTimes(2)
        for (const row of rows)
            expect(saved).toHaveBeenCalledWith(
                AnalyticsDefinition,
                expect.objectContaining({
                    ...row,
                    visibility: 'organization'
                })
            )
    })
    it('validates the entire batch before writes and rejects stale state or ownership changes', async () => {
        const input = consent(rows)
        rows[1].currentVersionId = randomUUID()
        await expect(service.authorizeOrganization(actor, input)).rejects.toThrow()
        expect(saved).not.toHaveBeenCalled()
        const fresh = consent(rows)
        rows[1].userId = randomUUID()
        await expect(service.authorizeOrganization(actor, fresh)).rejects.toThrow()
        expect(saved).not.toHaveBeenCalled()
    })
    it('keeps provider-level private dependencies blocked', async () => {
        providers.mockReturnValue([
            {
                descriptor: {
                    id: 'file.table',
                    sourceKinds: ['definition'],
                    sharing: { mode: 'owner_only', reasonCode: 'UPSTREAM_PRIVATE' }
                }
            }
        ])
        const plan = await service.inspect(actor, [
            { definitionId: rows[0].id, versionId: rows[0].currentVersionId!, providerId: 'file.table' }
        ])
        expect(plan[0]).toMatchObject({ canShare: false, reasonCode: 'UPSTREAM_PRIVATE' })
        await expect(service.authorizeOrganization(actor, consent(rows))).rejects.toThrow()
        expect(saved).not.toHaveBeenCalled()
    })
})
