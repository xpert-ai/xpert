jest.mock('../xpert.entity', () => ({ Xpert: class Xpert {} }))
jest.mock('../xpert.service', () => ({ XpertService: class XpertService {} }))

import { randomUUID } from 'node:crypto'
import { Logger } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { Test, TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { DataSource, EntitySchema } from 'typeorm'
import { IWFNTrigger, TXpertGraph, WorkflowNodeTypeEnum, XpertTypeEnum } from '@xpert-ai/contracts'
import { WorkflowTriggerRegistry } from '@xpert-ai/plugin-sdk'
import { RedisLockService } from '@xpert-ai/server-core'
import { HandoffQueueService } from '../../handoff/message-queue.service'
import { Xpert } from '../xpert.entity'
import { XpertService } from '../xpert.service'
import { XpertArchiveCommand } from '../commands/archive.command'
import { XpertPublishTriggersCommand } from '../commands/publish-triggers.command'
import { XpertArchiveHandler } from '../commands/handlers/archive.handler'
import { XpertPublishTriggersHandler } from '../commands/handlers/publish-triggers.handler'
import { XpertTriggerBootstrapRecoveryService } from './trigger-bootstrap-recovery.service'

// Use a disposable test database. Each suite owns its schema and two independent connection pools.
const databaseUrl = process.env.XPERT_TRIGGER_RECOVERY_TEST_DATABASE_URL
const postgres = databaseUrl ? describe : describe.skip
const schema = `trigger_recovery_${randomUUID().replace(/-/g, '')}`
class Owner {
    id: string
    role: Role
}
class Role {
    id: string
}
function gate() {
    let release: () => void = () => undefined
    const promise = new Promise<void>((resolve) => (release = resolve))
    return { promise, release }
}

postgres('Bootstrap and archival interleaving on PostgreSQL', () => {
    let bootstrapDatabase: DataSource
    let archiveDatabase: DataSource
    let module: TestingModule
    let recovery: XpertTriggerBootstrapRecoveryService
    let archive: XpertArchiveHandler
    let assistant: Xpert
    let running: boolean
    const events: string[] = []
    const provider = {
        bootstrap: { mode: 'replay_publish', critical: false },
        publish: jest.fn(async () => {
            running = true
            events.push('publish')
        }),
        stop: jest.fn(async () => {
            running = false
            events.push('stop')
        })
    }
    const entities = [
        new EntitySchema<Xpert>({
            name: 'Xpert',
            target: Xpert,
            columns: {
                id: { type: 'uuid', primary: true },
                tenantId: { type: 'varchar' },
                organizationId: { type: 'varchar' },
                workspaceId: { type: 'varchar' },
                type: { type: 'varchar' },
                slug: { type: 'varchar' },
                latest: { type: 'boolean' },
                active: { type: 'boolean' },
                publishAt: { type: 'timestamptz' },
                createdAt: { type: 'timestamptz', createDate: true },
                graph: { type: 'json' },
                options: { type: 'json', nullable: true }
            },
            relations: { createdBy: { type: 'many-to-one', target: 'Owner', joinColumn: true, nullable: true } }
        }),
        new EntitySchema<Owner>({
            name: 'Owner',
            target: Owner,
            columns: { id: { type: 'uuid', primary: true } },
            relations: { role: { type: 'many-to-one', target: 'Role', joinColumn: true, nullable: true } }
        }),
        new EntitySchema<Role>({ name: 'Role', target: Role, columns: { id: { type: 'uuid', primary: true } } })
    ]

    beforeAll(async () => {
        bootstrapDatabase = await new DataSource({
            type: 'postgres',
            url: databaseUrl,
            schema,
            entities,
            // Recovery must explicitly choose a fresh-read isolation level even if the database default differs.
            extra: {
                application_name: `${schema}_boot`,
                max: 4,
                options: '-c default_transaction_isolation=repeatable\\ read'
            }
        }).initialize()
        expect(await bootstrapDatabase.query('SHOW default_transaction_isolation')).toEqual([
            { default_transaction_isolation: 'repeatable read' }
        ])
        await bootstrapDatabase.query(`CREATE SCHEMA "${schema}"`)
        await bootstrapDatabase.synchronize()
        archiveDatabase = await new DataSource({
            type: 'postgres',
            url: databaseUrl,
            schema,
            entities,
            extra: { application_name: `${schema}_archive`, max: 4 }
        }).initialize()
        const repository = archiveDatabase.getRepository(Xpert)
        const commands = { execute: jest.fn() }
        module = await Test.createTestingModule({
            providers: [
                XpertTriggerBootstrapRecoveryService,
                XpertArchiveHandler,
                XpertPublishTriggersHandler,
                { provide: getRepositoryToken(Xpert), useValue: bootstrapDatabase.getRepository(Xpert) },
                {
                    provide: XpertService,
                    useValue: {
                        assertCanAuthorById: jest.fn(),
                        findOne: (id: string) => repository.findOneByOrFail({ id }),
                        repository
                    }
                },
                { provide: CommandBus, useValue: commands },
                { provide: WorkflowTriggerRegistry, useValue: { get: () => provider } },
                {
                    provide: RedisLockService,
                    useValue: { acquireLock: async () => 'test-lock', releaseLock: async () => true }
                },
                { provide: HandoffQueueService, useValue: {} }
            ]
        }).compile()
        commands.execute.mockImplementation((command: XpertPublishTriggersCommand) =>
            module.get(XpertPublishTriggersHandler).execute(command)
        )
        recovery = module.get(XpertTriggerBootstrapRecoveryService)
        archive = module.get(XpertArchiveHandler)
    })
    afterAll(async () => {
        await module?.close()
        if (archiveDatabase?.isInitialized) await archiveDatabase.destroy()
        if (bootstrapDatabase?.isInitialized) {
            await bootstrapDatabase.query(`DROP SCHEMA "${schema}" CASCADE`)
            await bootstrapDatabase.destroy()
        }
    })
    beforeEach(async () => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        events.length = 0
        running = true
        provider.publish.mockClear()
        provider.stop.mockClear()
        await bootstrapDatabase.getRepository(Xpert).clear()
        const trigger: IWFNTrigger = {
            id: 'schedule',
            key: 'schedule',
            type: WorkflowNodeTypeEnum.TRIGGER,
            from: 'schedule',
            config: { enabled: true }
        }
        const graph: TXpertGraph = {
            nodes: [{ key: 'schedule', type: 'workflow', position: { x: 0, y: 0 }, entity: trigger }],
            connections: []
        }
        assistant = await bootstrapDatabase.getRepository(Xpert).save(
            Object.assign(new Xpert(), {
                id: randomUUID(),
                tenantId: 'tenant',
                organizationId: 'org',
                workspaceId: 'workspace',
                type: XpertTypeEnum.Agent,
                slug: randomUUID(),
                latest: true,
                active: true,
                publishAt: new Date(),
                graph
            })
        )
    })
    afterEach(() => jest.restoreAllMocks())

    // Observe a real database lock wait instead of assuming that a delay proves serialization.
    async function waitForAdvisoryWait(name: string, finished: () => boolean) {
        const deadline = Date.now() + 5000
        while (Date.now() < deadline) {
            const rows: { waiting: boolean }[] = await bootstrapDatabase.query(
                `SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event = 'advisory') AS waiting`,
                [`${schema}_${name}`]
            )
            if (rows[0].waiting) return
            if (finished()) throw new Error(`${name} finished without waiting for the shared lifecycle lock`)
            await new Promise((resolve) => setTimeout(resolve, 10))
        }
        throw new Error(`${name} did not wait for the lifecycle lock`)
    }
    async function expectArchived() {
        expect((await bootstrapDatabase.getRepository(Xpert).findOneByOrFail({ id: assistant.id })).active).toBe(false)
        expect(running).toBe(false)
    }

    it('rereads availability after archive commits between the startup scan and replay', async () => {
        const scanned = gate(),
            resume = gate()
        const repository = bootstrapDatabase.getRepository(Xpert)
        const find = repository.find.bind(repository)
        jest.spyOn(repository, 'find').mockImplementationOnce(async (options) => {
            const snapshot = await find(options)
            scanned.release()
            await resume.promise
            return snapshot
        })
        const recovering = recovery.onApplicationBootstrap()
        try {
            await scanned.promise
            await archive.execute(new XpertArchiveCommand(assistant.id))
        } finally {
            resume.release()
            await recovering
        }
        expect(provider.publish).not.toHaveBeenCalled()
        await expectArchived()
    })

    it('waits for in-flight archive cleanup before rereading and skips activation', async () => {
        const stopping = gate(),
            finishStop = gate()
        provider.stop.mockImplementationOnce(async () => {
            stopping.release()
            await finishStop.promise
            running = false
            events.push('stop')
        })
        const archiving = archive.execute(new XpertArchiveCommand(assistant.id))
        await stopping.promise
        let recovered = false
        const recovering = recovery.onApplicationBootstrap().finally(() => (recovered = true))
        try {
            await waitForAdvisoryWait('boot', () => recovered)
        } finally {
            finishStop.release()
            await Promise.all([archiving, recovering])
        }
        expect(provider.publish).not.toHaveBeenCalled()
        await expectArchived()
    })

    it('holds the lifecycle lock through activation so a later archive stops the recovered trigger', async () => {
        const publishing = gate(),
            finishPublish = gate()
        provider.publish.mockImplementationOnce(async () => {
            publishing.release()
            await finishPublish.promise
            running = true
            events.push('publish')
        })
        const recovering = recovery.onApplicationBootstrap()
        await publishing.promise
        let archived = false
        const archiving = archive.execute(new XpertArchiveCommand(assistant.id)).finally(() => (archived = true))
        try {
            await waitForAdvisoryWait('archive', () => archived)
        } finally {
            finishPublish.release()
            await Promise.all([recovering, archiving])
        }
        expect(events).toEqual(['publish', 'stop'])
        await expectArchived()
    })
})
