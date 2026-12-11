jest.mock('../../chat-conversation/conversation.entity', () => {
    const { Entity, PrimaryColumn } = jest.requireActual('typeorm')
    class ChatConversation {}
    Entity('review_chatconversation')(ChatConversation)
    PrimaryColumn({ type: 'uuid' })(ChatConversation.prototype, 'id')
    return { ChatConversation }
})
jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { DataSource, Entity, PrimaryColumn, FindOptionsWhere } from 'typeorm'
import { SandboxManagedServiceEntity } from '../sandbox-managed-service.entity'
import { SandboxManagedServiceService } from '../sandbox-managed-service.service'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { PluginSandboxOperationsService } from './plugin-operations.service'
import { SandboxAcquireBackendCommand } from '../commands/acquire-backend.command'
import { SandboxFindBackendCommand } from '../commands/find-backend.command'
import { PluginSandboxOperationScope } from '@xpert-ai/plugin-sdk'
import { IUser } from '@xpert-ai/contracts'
import { createExecutionIdentity, ResolveExecutionIdentityCommand, LoadedPluginRecord } from '@xpert-ai/server-core'

const url = process.env.XPERT_SANDBOX_OPERATIONS_TEST_DATABASE_URL
const integration = url ? describe : describe.skip

// Use the real managed-service metadata and repository; only unrelated FK targets are minimal fixtures.
integration('plugin operations / PostgreSQL', () => {
    const schema = `plugin_operations_${randomUUID().replace(/-/g, '')}`
    const owner: PluginSandboxOperationScope = {
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        userId: randomUUID(),
        pluginName: '@fixture/independent-operation'
    }
    const conversationId = randomUUID(),
        ordinaryId = randomUUID(),
        installationId = randomUUID()
    let db: DataSource
    @Entity('review_user')
    class User {
        @PrimaryColumn({ type: 'uuid' }) id: string
    }
    @Entity('review_tenant')
    class Tenant {
        @PrimaryColumn({ type: 'uuid' }) id: string
    }
    @Entity('review_organization')
    class Organization {
        @PrimaryColumn({ type: 'uuid' }) id: string
    }
    const entities = [SandboxManagedServiceEntity, Tenant, Organization, User, ChatConversation]
    beforeAll(async () => {
        db = await new DataSource({
            type: 'postgres',
            url,
            schema,
            entities,
            synchronize: false,
            extra: { options: `-c search_path=${schema},public` }
        }).initialize()
        await db.query(`CREATE SCHEMA "${schema}"`)
        await db.synchronize()
        for (const [name, id] of [
            ['Tenant', owner.tenantId],
            ['Organization', owner.organizationId],
            ['User', owner.userId],
            ['ChatConversation', conversationId]
        ]) {
            await db.getRepository(name).insert({ id })
        }
    })
    afterAll(async () => {
        if (db?.isInitialized) {
            await db.query(`DROP SCHEMA "${schema}" CASCADE`)
            await db.destroy()
        }
    })

    it('relaxes the legacy NOT NULL constraint without replacing the column, rows or conversation cascade', async () => {
        const rows = db.getRepository(SandboxManagedServiceEntity)
        await rows.save(
            new SandboxManagedServiceEntity({
                id: ordinaryId,
                tenantId: owner.tenantId,
                organizationId: owner.organizationId,
                createdById: owner.userId,
                conversationId,
                provider: 'fixture',
                name: 'ordinary',
                command: 'echo ordinary',
                workingDirectory: '/workspace',
                status: 'running',
                transportMode: 'none'
            })
        )
        await db.query(`ALTER TABLE "${schema}".sandbox_managed_service ALTER COLUMN "conversationId" SET NOT NULL`)
        const changes = await db.driver.createSchemaBuilder().log()
        expect(changes.upQueries.map((query) => query.query).join('\n')).toContain('DROP NOT NULL')
        expect(changes.upQueries.some((query) => /DROP COLUMN|DROP TABLE/i.test(query.query))).toBe(false)
        await db.synchronize()
        expect(await rows.findOneBy({ id: ordinaryId } as FindOptionsWhere<SandboxManagedServiceEntity>)).toMatchObject(
            { conversationId, command: 'echo ordinary' }
        )
        const runner = db.createQueryRunner()
        try {
            expect(
                (await runner.getTable(`${schema}.sandbox_managed_service`)).columns.find(
                    (column) => column.name === 'conversationId'
                ).isNullable
            ).toBe(true)
        } finally {
            await runner.release()
        }
    })

    it('persists independent metadata, atomically claims one launch, and preserves background rows on restart', async () => {
        const rows = db.getRepository(SandboxManagedServiceEntity)
        const backend = {
            id: 'original-environment',
            execute: jest.fn(),
            executionEnvironment: { capabilities: ['managed-process-tree-termination'] },
            startService: jest.fn(async () => ({ status: 'running' })),
            restartService: jest.fn(),
            stopService: jest.fn(),
            listServices: jest.fn(async ({ services }) => ({
                services: services.map((service) => ({ ...service, status: 'running' }))
            })),
            getServiceLogs: jest.fn()
        }
        const acquire = jest.fn(async () => ({ backend })),
            find = jest.fn(async () => ({ backend }))
        const commands = {
            execute: async (command) => {
                if (command instanceof ResolveExecutionIdentityCommand)
                    return createExecutionIdentity(
                        { id: owner.userId, tenantId: owner.tenantId, isActive: true } as IUser,
                        command.actor
                    )
                if (command instanceof SandboxAcquireBackendCommand) return acquire()
                if (command instanceof SandboxFindBackendCommand) return find()
                throw new Error('Unexpected command')
            }
        }
        const installed = {
            find: async () => [
                {
                    id: installationId,
                    packageName: owner.pluginName,
                    level: 'system',
                    scopeKey: 'system:global',
                    configurationStatus: 'valid'
                }
            ]
        }
        const loaded = [{ packageName: owner.pluginName, scopeKey: 'system:global' }] as LoadedPluginRecord[]
        const create = () =>
            new PluginSandboxOperationsService(
                rows,
                installed as never,
                commands as never,
                { resolve: () => ({ ensureRoot: async () => undefined }) } as never,
                { mapVolumeToWorkspace: () => ({ workspaceRoot: '/operation' }) } as never,
                loaded
            ).createScopedApi(owner)
        const api = create(),
            operationId = randomUUID()
        const receipts = await Promise.all([
            api.prepare({ operationId, provider: 'fixture' }),
            api.prepare({ operationId, provider: 'fixture' })
        ])
        expect(receipts[0]).toEqual(receipts[1])
        const receipt = receipts[0],
            checkpoint = jest.fn(async () => undefined)
        const input = { command: '/bin/echo', args: ['test'], environment: { SECRET: 'transient' }, timeoutMs: 5000 }
        await Promise.all([api.start(receipt, input, checkpoint), api.start(receipt, input, checkpoint)])
        expect(backend.startService).toHaveBeenCalledTimes(1)
        expect(checkpoint).toHaveBeenCalledTimes(1)
        expect(
            await rows.findOneBy({ id: receipt.processId } as FindOptionsWhere<SandboxManagedServiceEntity>)
        ).toMatchObject({
            conversationId: null,
            ownerExecutionId: receipt.processId,
            metadata: { kind: 'plugin-operation', installationId, owner, receipt }
        })
        expect(
            JSON.stringify(
                await rows.findOneBy({ id: receipt.processId } as FindOptionsWhere<SandboxManagedServiceEntity>)
            )
        ).not.toContain('transient')
        const management = new SandboxManagedServiceService(rows, {} as never, {} as never, {} as never)
        await management.onModuleInit()
        expect(await rows.findOneBy({ id: ordinaryId } as FindOptionsWhere<SandboxManagedServiceEntity>)).toMatchObject(
            { status: 'lost' }
        )
        expect(
            await rows.findOneBy({ id: receipt.processId } as FindOptionsWhere<SandboxManagedServiceEntity>)
        ).toMatchObject({ status: 'running' })
        acquire.mockClear()
        expect(await create().prepare({ operationId, provider: 'fixture' })).toEqual(receipt)
        expect(await create().inspect(receipt)).toEqual({ state: 'running' })
        expect(acquire).not.toHaveBeenCalled()
        await db.getRepository('ChatConversation').delete({ id: conversationId })
        expect(await rows.findOneBy({ id: ordinaryId } as FindOptionsWhere<SandboxManagedServiceEntity>)).toBeNull()
        expect(
            await rows.findOneBy({ id: receipt.processId } as FindOptionsWhere<SandboxManagedServiceEntity>)
        ).not.toBeNull()
    })
})
