import { randomUUID } from 'node:crypto'
import { DataSource, EntitySchema } from 'typeorm'
import { XpertTypeEnum } from '@xpert-ai/contracts'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { XpertWorkspaceBaseService } from '../../xpert-workspace'
import { Xpert } from '../xpert.entity'
import { XpertService } from '../xpert.service'

describe('Assistant settings during authoring', () => {
    afterEach(() => {
        jest.restoreAllMocks()
    })

    async function setup() {
        const assistant = Object.assign(new Xpert(), {
            id: 'assistant',
            tenantId: 'tenant',
            organizationId: 'org',
            app: { enabled: true, public: true, publicWorkbenchOnly: false }
        })
        const stored = { ...assistant }
        // Persist only the submitted fields. Hydrating the save result cannot change the stored row.
        const save = jest.fn(async (value: object) => {
            Object.assign(stored, value)
            return { ...value }
        })
        const module = await Test.createTestingModule({
            providers: [XpertService, { provide: getRepositoryToken(Xpert), useValue: { save } }]
        })
            .useMocker(() => ({}))
            .compile()
        const service = module.get(XpertService)
        jest.spyOn(service, 'findOne').mockResolvedValue(assistant)
        jest.spyOn(XpertWorkspaceBaseService.prototype, 'save').mockImplementation(async (value) => {
            await save(value)
            return Object.assign(new Xpert(), value)
        })
        return { module, assistant, service, save, stored }
    }

    it.each(['saveDraft', 'updateDraft'] as const)('keeps a concurrent web policy change during %s', async (method) => {
        const { service, assistant, stored, save, module } = await setup()
        jest.spyOn(service, 'validate').mockImplementation(async () => {
            stored.app = { ...stored.app, publicWorkbenchOnly: true }
            return []
        })
        await service[method](assistant.id, { team: { title: 'Edited' }, nodes: [], connections: [] })
        expect(save).toHaveBeenCalledTimes(1)
        expect(stored.draft?.team?.title).toBe('Edited')
        expect(stored.app.publicWorkbenchOnly).toBe(true)
        await module.close()
    })

    it('keeps the current policy when saving unrelated integration changes', async () => {
        const { service, assistant, save, stored, module } = await setup()
        jest.spyOn(service, 'assertCanAuthorById').mockResolvedValue()
        jest.spyOn(service, 'validateTagAssociations').mockResolvedValue()
        stored.app = { ...stored.app, publicWorkbenchOnly: true }
        await service.save(assistant)
        expect(save).toHaveBeenCalledTimes(1)
        expect(save.mock.calls[0][0]).not.toHaveProperty('app')
        expect(stored.app.publicWorkbenchOnly).toBe(true)
        await module.close()
    })

    const url = process.env.XPERT_EXECUTION_TEST_DATABASE_URL
    const integration = url ? it : it.skip
    integration('keeps the slug read-only across rollback and ignores the stale integration timestamp', async () => {
        if (!new URL(url).pathname.startsWith('/xpert_execution_test_')) throw Error('Dedicated test database required')
        const schema = 'app_versions_' + randomUUID().replace(/-/g, '')
        const entity = new EntitySchema<Xpert>({
            name: 'Xpert',
            target: Xpert,
            columns: {
                id: { type: String, primary: true },
                tenantId: { type: String },
                organizationId: { type: String },
                workspaceId: { type: String },
                slug: { type: String },
                type: { type: String },
                latest: { type: Boolean },
                title: { type: String, nullable: true },
                app: { type: 'json', nullable: true },
                updatedAt: { type: 'timestamptz', updateDate: true },
                deletedAt: { type: 'timestamptz', nullable: true },
                businessAreaId: { type: String, nullable: true },
                updatedById: { type: String, nullable: true }
            }
        })
        const db = await new DataSource({ type: 'postgres', url, schema, entities: [entity] }).initialize()
        try {
            await db.query(`CREATE SCHEMA ${schema}`)
            await db.synchronize()
            const repository = db.getRepository(entity)
            const module = await Test.createTestingModule({
                providers: [XpertService, { provide: getRepositoryToken(Xpert), useValue: repository }]
            })
                .useMocker(() => ({}))
                .compile()
            const service = module.get(XpertService)
            const shared = {
                tenantId: 'tenant',
                organizationId: 'org',
                workspaceId: 'workspace',
                type: XpertTypeEnum.Agent,
                slug: 'demo',
                updatedAt: new Date('2026-01-01T00:00:00Z')
            }
            const app = { enabled: true, public: true, publicWorkbenchOnly: false }
            await repository.save([
                { ...shared, id: 'previous', latest: false, app },
                { ...shared, id: 'current', latest: true, app }
            ])
            const read = (id: string) => repository.findOneByOrFail({ id })
            const stale = await read('current')
            const previous = await read('previous')
            jest.spyOn(service, 'assertCanAuthorById').mockResolvedValue()
            jest.spyOn(service, 'validateTagAssociations').mockResolvedValue()
            jest.spyOn(service, 'findOne').mockResolvedValue(previous)
            jest.spyOn(service, 'findAll').mockResolvedValue({ items: [stale], total: 1 })
            jest.spyOn(XpertWorkspaceBaseService.prototype, 'save').mockImplementation(async (value) =>
                repository.save(Object.assign(new Xpert(), value))
            )
            await repository.update('current', { app: { ...app, publicWorkbenchOnly: true } })
            await service.save({ ...stale, title: 'Changed' })
            const edited = await read('current')
            expect(edited.app.publicWorkbenchOnly).toBe(true)
            await service.setAsLatest(previous.id)
            expect((await read('current')).latest).toBe(false)
            expect(await read('previous')).toMatchObject({
                latest: true,
                app: { ...app, publicWorkbenchOnly: true }
            })
            expect(edited.updatedAt.getTime()).toBeGreaterThan(stale.updatedAt.getTime())
            await module.close()
        } finally {
            await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
            await db.destroy()
        }
    })
})
