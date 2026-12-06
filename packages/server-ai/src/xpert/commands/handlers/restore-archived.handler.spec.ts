jest.mock('../../xpert.service', () => ({ XpertService: class XpertService {} }))
import { ForbiddenException } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { Xpert } from '../../xpert.entity'
import { XpertService } from '../../xpert.service'
import { XpertRestoreArchivedCommand } from '../restore-archived.command'
import { XpertRestoreArchivedHandler } from './restore-archived.handler'

describe('Restore archived Assistant', () => {
    async function fixture() {
        const current = Object.assign(new Xpert(), {
            id: 'latest',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'workspace',
            slug: 'expert',
            type: 'agent',
            latest: true,
            active: false,
            version: '2',
            publishAt: new Date('2026-01-01'),
            graph: { nodes: [], connections: [] },
            draft: { team: { name: 'unpublished changes' }, nodes: [], connections: [] }
        })
        const repository = {
            findOne: jest.fn(async () => current),
            update: jest.fn(async () => {
                current.active = true
            })
        }
        const manager = { query: jest.fn(), getRepository: () => repository }
        const service = {
            assertCanAuthorById: jest.fn(),
            findOne: jest.fn(async () => current),
            repository: {
                manager: {
                    transaction: jest.fn(async (work: (value: typeof manager) => Promise<unknown>) => work(manager))
                }
            }
        }
        const commands = { execute: jest.fn() }
        const module = await Test.createTestingModule({
            providers: [
                XpertRestoreArchivedHandler,
                { provide: XpertService, useValue: service },
                { provide: CommandBus, useValue: commands }
            ]
        }).compile()
        return {
            module,
            handler: module.get(XpertRestoreArchivedHandler),
            current,
            repository,
            manager,
            service,
            commands
        }
    }
    it('requires authoring access before reading or activating anything', async () => {
        const f = await fixture()
        f.service.assertCanAuthorById.mockRejectedValue(new ForbiddenException())
        await expect(f.handler.execute(new XpertRestoreArchivedCommand('latest'))).rejects.toMatchObject({
            status: 403
        })
        expect(f.service.findOne).not.toHaveBeenCalled()
        expect(f.commands.execute).not.toHaveBeenCalled()
        await f.module.close()
    })
    it('restores the exact published graph and enables only the latest definition, preserving the version and draft', async () => {
        const f = await fixture()
        const { graph, draft, publishAt } = f.current
        f.commands.execute.mockImplementation(async (command) => {
            expect(f.current.active).toBe(false)
            expect(command.xpert.graph).toBe(graph)
            expect(command.xpert.active).toBe(true)
            expect(command.options).toEqual({ strict: true })
        })
        await expect(f.handler.execute(new XpertRestoreArchivedCommand('latest'))).resolves.toEqual({ restored: true })
        expect(f.repository.update).toHaveBeenCalledWith(
            {
                id: 'latest',
                tenantId: 'tenant',
                organizationId: 'org',
                workspaceId: 'workspace',
                type: 'agent',
                slug: 'expert'
            },
            { active: true }
        )
        expect(f.current.version).toBe('2')
        expect(f.current.publishAt).toBe(publishAt)
        expect(f.current.draft).toBe(draft)
        expect(f.manager.query).toHaveBeenCalledWith(
            expect.stringContaining('pg_advisory_xact_lock'),
            expect.any(Array)
        )
        // A second request, after the first transaction, must not activate triggers twice.
        await f.handler.execute(new XpertRestoreArchivedCommand('latest'))
        expect(f.commands.execute).toHaveBeenCalledTimes(1)
        expect(f.repository.update).toHaveBeenCalledTimes(1)
        await f.module.close()
    })
    it('restores an unpublished draft without activating or publishing it', async () => {
        const f = await fixture()
        f.current.publishAt = null
        await f.handler.execute(new XpertRestoreArchivedCommand('latest'))
        expect(f.current.active).toBe(true)
        expect(f.current.publishAt).toBeNull()
        expect(f.commands.execute).not.toHaveBeenCalled()
        await f.module.close()
    })
    it.each(['historical', 'pending publication'])('rejects %s without side effects', async (state) => {
        const f = await fixture()
        if (state === 'historical') f.current.latest = false
        else f.current.options = { pendingPublication: { version: '2' } }
        await expect(f.handler.execute(new XpertRestoreArchivedCommand('latest'))).rejects.toMatchObject({
            status: 409
        })
        expect(f.commands.execute).not.toHaveBeenCalled()
        expect(f.repository.update).not.toHaveBeenCalled()
        await f.module.close()
    })
    it.each([true, false])(
        'keeps the Assistant archived on activation failure; cleanup complete: %s',
        async (cleanupComplete) => {
            const f = await fixture()
            f.commands.execute.mockRejectedValueOnce(new Error('provider unavailable'))
            if (!cleanupComplete) f.commands.execute.mockRejectedValueOnce(new Error('stop unavailable'))
            await expect(f.handler.execute(new XpertRestoreArchivedCommand('latest'))).rejects.toMatchObject({
                status: 503,
                response: { code: 'ASSISTANT_RESTORE_FAILED', restored: false, triggerCleanupComplete: cleanupComplete }
            })
            expect(f.repository.update).not.toHaveBeenCalled()
            expect(f.current.active).toBe(false)
            expect(f.commands.execute.mock.calls[1][0]).toMatchObject({
                xpert: { active: false, graph: { nodes: [], connections: [] } },
                options: { previousGraph: f.current.graph }
            })
            await f.module.close()
        }
    )
})
