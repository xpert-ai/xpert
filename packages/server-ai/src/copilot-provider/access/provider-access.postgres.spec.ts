import { RequestContextMiddleware as LegacyContextMiddleware } from '../../../../server/src/core/context/request-context.middleware'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DataSource, EntitySchema } from 'typeorm'
import { AiModelTypeEnum, UserType } from '@xpert-ai/contracts'
import { RequestContext, RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import { Copilot } from '../../copilot/copilot.entity'
import { CopilotService } from '../../copilot/copilot.service'
import { CopilotProvider } from '../copilot-provider.entity'
import { CopilotProviderService } from '../copilot-provider.service'
import { CopilotProviderModel } from '../models/copilot-provider-model.entity'
import { CopilotProviderModelService } from '../models/copilot-provider-model.service'

const describePostgres = process.env.XPERT_TEST_POSTGRES === '1' ? describe : describe.skip
describePostgres('provider SQL isolation and persistence', () => {
    jest.setTimeout(60000)
    const container = `xpert-provider-${randomUUID().slice(0, 8)}`
    const tenantId = randomUUID(),
        organizationId = randomUUID(),
        owner = randomUUID(),
        other = randomUUID()
    const common = {
        id: { type: 'uuid' as const, primary: true, generated: 'uuid' as const },
        tenantId: { type: 'uuid' as const },
        organizationId: { type: 'uuid' as const, nullable: true }
    }
    let database: DataSource,
        connections: CopilotService,
        providers: CopilotProviderService,
        models: CopilotProviderModelService
    let started = false
    const docker = (...args: string[]) =>
        execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    const migration = readFileSync(
        join(__dirname, '../../copilot/migrations/20261213000100-provider-ownership.sql'),
        'utf8'
    )
    const migrationCheck = readFileSync(
        join(__dirname, '../../copilot/migrations/checks/20261213000100-provider-ownership.sql'),
        'utf8'
    )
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
            'POSTGRES_HOST_AUTH_METHOD=trust',
            '--tmpfs',
            '/var/lib/postgresql/data',
            'pgvector/pgvector:pg15'
        )
        started = true
        const port = Number(docker('port', container, '5432/tcp').split(':').pop())
        for (let attempt = 0; attempt < 80; attempt++) {
            try {
                docker('exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres')
                break
            } catch {
                await new Promise((resolve) => setTimeout(resolve, 100))
            }
        }
        database = await new DataSource({
            type: 'postgres',
            host: '127.0.0.1',
            port,
            username: 'postgres',
            database: 'postgres',
            synchronize: true,
            entities: [
                new EntitySchema({ name: 'ScopeTenantFixture', columns: { id: { type: 'uuid', primary: true } } }),
                new EntitySchema<Copilot>({
                    name: 'Copilot',
                    target: Copilot,
                    tableName: 'copilot',
                    columns: {
                        ...common,
                        name: { type: String },
                        enabled: { type: Boolean, default: true },
                        createdById: { type: 'uuid', nullable: true },
                        visibility: { type: 'varchar', nullable: true },
                        deletedAt: { type: 'timestamptz', nullable: true, deleteDate: true },
                        createdAt: { type: 'timestamptz', createDate: true }
                    },
                    relations: {
                        tenant: { type: 'many-to-one', target: 'ScopeTenantFixture', joinColumn: { name: 'tenantId' } },
                        modelProvider: {
                            type: 'one-to-one',
                            target: 'CopilotProvider',
                            inverseSide: 'copilot',
                            eager: true
                        }
                    }
                }),
                new EntitySchema<CopilotProvider>({
                    name: 'CopilotProvider',
                    target: CopilotProvider,
                    tableName: 'copilot_provider',
                    columns: {
                        ...common,
                        copilotId: { type: 'uuid' },
                        providerName: { type: String },
                        credentials: { type: 'json', nullable: true },
                        isValid: { type: Boolean, nullable: true },
                        options: { type: 'json', nullable: true }
                    },
                    relations: {
                        tenant: { type: 'many-to-one', target: 'ScopeTenantFixture', joinColumn: { name: 'tenantId' } },
                        copilot: { type: 'one-to-one', target: 'Copilot', joinColumn: { name: 'copilotId' } },
                        models: { type: 'one-to-many', target: 'CopilotProviderModel', inverseSide: 'provider' }
                    }
                }),
                new EntitySchema<CopilotProviderModel>({
                    name: 'CopilotProviderModel',
                    target: CopilotProviderModel,
                    tableName: 'copilot_provider_model',
                    columns: {
                        ...common,
                        providerId: { type: 'uuid' },
                        providerName: { type: String, nullable: true },
                        modelName: { type: String },
                        modelType: { type: String },
                        isValid: { type: Boolean, nullable: true },
                        modelProperties: { type: 'json', nullable: true }
                    },
                    relations: {
                        tenant: { type: 'many-to-one', target: 'ScopeTenantFixture', joinColumn: { name: 'tenantId' } },
                        provider: { type: 'many-to-one', target: 'CopilotProvider', joinColumn: { name: 'providerId' } }
                    }
                })
            ]
        }).initialize()
        await database.query(migration)
        await database.query('INSERT INTO scope_tenant_fixture (id) VALUES ($1)', [tenantId])
        providers = new CopilotProviderService(database.getRepository(CopilotProvider))
        connections = new CopilotService(
            database.getRepository(Copilot),
            {} as never,
            providers,
            {} as never,
            {} as never,
            {} as never
        )
        models = new CopilotProviderModelService(
            database.getRepository(CopilotProviderModel),
            providers,
            {} as never,
            { handleConfiguredModelDeleted: jest.fn() } as never
        )
    })
    afterAll(async () => {
        await database?.destroy()
        if (started) docker('rm', '-f', container)
    })
    beforeEach(async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(owner)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: owner,
            tenantId,
            type: UserType.USER
        } as ReturnType<typeof RequestContext.currentUser>)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        await database.query('TRUNCATE copilot_provider_model, copilot_provider, copilot CASCADE')
    })
    afterEach(() => jest.restoreAllMocks())
    function withIdentity(action: () => Promise<void>) {
        const request = {
            user: { id: owner, tenantId, type: UserType.USER },
            headers: { 'organization-id': organizationId, 'x-scope-level': 'organization' }
        }
        return new Promise<void>((resolve, reject) =>
            new LegacyContextMiddleware().use(request, {}, () => {
                new RequestContextMiddleware().use(request as never, {} as never, () => {
                    void action().then(resolve, reject)
                })
            })
        )
    }
    async function seed(name: string, userId: string | null, org = organizationId) {
        const connection = await database.getRepository(Copilot).save({
            tenantId,
            organizationId: org,
            name,
            createdById: userId,
            visibility: userId ? 'private' : null
        })
        const provider = await database.getRepository(CopilotProvider).save({
            tenantId,
            organizationId: org,
            copilotId: connection.id,
            providerName: 'fixture',
            credentials: { api_key: name }
        })
        const model = await database.getRepository(CopilotProviderModel).save({
            tenantId,
            organizationId: org,
            providerId: provider.id,
            modelName: name,
            modelType: AiModelTypeEnum.LLM
        })
        return { connection, provider, model }
    }
    it('filters before pagination/counting and rejects direct IDs even for administrators', () =>
        withIdentity(async () => {
            const shared = await seed('shared', null),
                own = await seed('own', owner),
                foreign = await seed('foreign', other)
            await seed('other-org', owner, randomUUID())
            const page = await connections.paginate({ take: 1, order: { name: 'ASC' } })
            expect(page.total).toBe(2)
            expect(page.items).toHaveLength(1)
            expect(await connections.countBy({})).toBe(2)
            expect((await providers.findAll()).items.map((item) => item.id).sort()).toEqual(
                [shared.provider.id, own.provider.id].sort()
            )
            expect((await models.findAll()).items.map((item) => item.id).sort()).toEqual(
                [shared.model.id, own.model.id].sort()
            )
            await expect(connections.findOne(foreign.connection.id)).rejects.toThrow()
            await expect(providers.findOne(foreign.provider.id)).rejects.toThrow()
            await expect(models.findOne(foreign.model.id)).rejects.toThrow()
            expect(
                (await providers.findAll({ where: { copilot: { id: own.connection.id } } })).items.map(
                    (item) => item.id
                )
            ).toEqual([own.provider.id])
            expect(
                (await models.findAll({ where: { provider: { id: own.provider.id } } })).items.map((item) => item.id)
            ).toEqual([own.model.id])
            expect((await models.findAll({ where: { provider: { copilot: { createdById: other } } } })).items).toEqual(
                []
            )
        }))
    it('excludes archived connections from provider and model queries while retaining legacy shared rows', () =>
        withIdentity(async () => {
            const shared = await seed('legacy', null)
            const own = await seed('own', owner)
            const foreign = await seed('foreign', other)
            // Old data may retain both the provider and its models after the parent is soft-deleted.
            await database.getRepository(Copilot).softDelete([own.connection.id, foreign.connection.id])

            expect(await providers.findAll()).toMatchObject({ total: 1, items: [{ id: shared.provider.id }] })
            expect(await providers.paginate({ take: 1 })).toMatchObject({
                total: 1,
                items: [{ id: shared.provider.id }]
            })
            expect(await models.findAll()).toMatchObject({ total: 1, items: [{ id: shared.model.id }] })
            await expect(providers.findOne(foreign.provider.id)).rejects.toMatchObject({ status: 404 })
            await expect(models.findOne(own.model.id)).rejects.toMatchObject({ status: 404 })
            const visible = await providers.findVisibleByCopilotIds([
                shared.connection.id,
                own.connection.id,
                foreign.connection.id
            ])
            expect([...visible.keys()]).toEqual([shared.connection.id])
        }))

    it('requires a live tenant parent even when loading relations with deleted rows', () =>
        withIdentity(async () => {
            const active = await seed('tenant', null, null)
            const archived = await seed('archived', null, null)
            await database.getRepository(Copilot).softDelete(archived.connection.id)
            const ids = [active.connection.id, archived.connection.id]
            for (const org of [organizationId, null]) {
                const providersById = await providers.findVisibleByCopilotIds(ids, {
                    organizationId: org,
                    findOptions: { withDeleted: true }
                })
                expect([...providersById.keys()]).toEqual([active.connection.id])
            }
        }))

    it('hides a private provider from its creator after switching organizations, including by ID', () =>
        withIdentity(async () => {
            const own = await seed('own', owner)
            expect((await providers.findVisibleByCopilotIds([own.connection.id])).size).toBe(1)
            jest.mocked(RequestContext.getOrganizationId).mockReturnValue(randomUUID())
            await expect(connections.findOne(own.connection.id)).rejects.toThrow()
            await expect(providers.findOne(own.provider.id)).rejects.toThrow()
            await expect(models.findOne(own.model.id)).rejects.toThrow()
            expect((await providers.findVisibleByCopilotIds([own.connection.id], { organizationId })).size).toBe(0)
        }))

    it('keeps shared providers visible when the same creator also has a private one', () =>
        withIdentity(async () => {
            const input = { providerName: 'fixture', credentials: { api_key: 'test-only' } }
            const own = await providers.saveNamedConnection(input, 'own')
            const shared = await providers.saveNamedConnection(input, 'shared', 'organization')
            jest.mocked(RequestContext.currentUserId).mockReturnValue(other)
            expect((await connections.findAll()).items.map((item) => item.id)).toEqual([shared.copilotId])
            await expect(providers.findOne(own.id)).rejects.toThrow()
            await expect(providers.saveNamedConnection({ ...input, id: shared.id }, 'updated')).resolves.toMatchObject({
                id: shared.id
            })
            expect(await connections.findOne(shared.copilotId)).toMatchObject({
                visibility: 'organization',
                createdById: owner
            })
        }))

    it('scopes model deletion to the owner and checks the provider in the same organization', () =>
        withIdentity(async () => {
            const own = await seed('own', owner)
            const foreign = await seed('foreign', other)
            await expect(models.deleteModel(foreign.model.id, foreign.provider.id)).rejects.toThrow()
            await expect(models.deleteModel(own.model.id, own.provider.id)).resolves.toMatchObject({ affected: 1 })
            expect(await database.getRepository(CopilotProviderModel).count()).toBe(1)
        }))

    it('denies member writes to shared providers and defaults to a private provider', () =>
        withIdentity(async () => {
            const shared = await seed('shared', null)
            const input = { providerName: 'fixture', credentials: { api_key: 'replacement' } }
            jest.mocked(RequestContext.hasPermission).mockImplementation((permission) => permission === 'COPILOT_VIEW')
            await expect(providers.saveNamedConnection(input, 'tenant', 'tenant')).rejects.toMatchObject({
                status: 403
            })
            await expect(providers.saveNamedConnection(input, 'shared', 'organization')).rejects.toMatchObject({
                status: 403
            })
            await expect(providers.update(shared.provider.id, input)).rejects.toMatchObject({ status: 403 })
            const personal = await providers.saveNamedConnection(input, 'own')
            await expect(
                providers.saveNamedConnection({ ...input, id: personal.id }, 'renamed')
            ).resolves.toMatchObject({
                id: personal.id
            })
        }))

    it('uses the same save method for both scopes and preserves the owner on replacement', () =>
        withIdentity(async () => {
            const input = { providerName: 'fixture', credentials: { api_key: 'test-only' } }
            const created = await providers.saveNamedConnection(input, 'owner', 'private')
            const shared = await providers.saveNamedConnection(input, 'shared', 'organization')
            const updated = await providers.saveNamedConnection(
                { ...input, id: created.id, credentials: { api_key: 'replacement' } },
                'renamed'
            )
            expect(updated.copilotId).toEqual(created.copilotId)
            expect(await connections.findOne(created.copilotId)).toMatchObject({
                visibility: 'private',
                createdById: owner
            })
            expect(await connections.findOne(shared.copilotId)).toMatchObject({
                visibility: 'organization',
                createdById: owner
            })
            expect((await providers.findOne(created.id)).credentials).toEqual({ api_key: 'replacement' })
            expect(
                (await connections.findAll({ where: { visibility: 'private', createdById: owner } })).items.map(
                    (x) => x.id
                )
            ).toEqual([created.copilotId])
        }))

    it('is idempotent and leaves existing shared credentials and identity intact', () =>
        withIdentity(async () => {
            const legacy = await seed('legacy', null)
            const tenant = await seed('tenant', null, null)
            const own = await seed('own', owner)
            await database.query('UPDATE copilot SET "createdById" = $1 WHERE visibility IS NULL', [other])
            await database.query('UPDATE copilot_provider SET credentials = $1 WHERE id = $2', [
                JSON.stringify({ api_key: 'legacy-plaintext' }),
                legacy.provider.id
            ])
            await database.query(migration)
            await database.query(migration)
            expect(await database.query(migrationCheck)).toEqual([])
            const connection = await connections.findOne(legacy.connection.id)
            expect(connection).toMatchObject({ visibility: 'organization', createdById: other })
            expect(await database.getRepository(Copilot).findOneBy({ id: tenant.connection.id })).toMatchObject({
                visibility: 'tenant',
                createdById: other
            })
            expect(await connections.findOne(own.connection.id)).toMatchObject({
                visibility: 'private',
                createdById: owner
            })
            await expect(
                database.query('UPDATE copilot SET "createdById" = null WHERE id = $1', [own.connection.id])
            ).rejects.toThrow()
            expect(connection.modelProvider.credentials).toEqual({ api_key: 'legacy-plaintext' })
            await expect(
                database.query(
                    `UPDATE copilot SET visibility='private', "createdById" = $1, "organizationId"=null WHERE id=$2`,
                    [owner, legacy.connection.id]
                )
            ).rejects.toThrow()
        }))
})
