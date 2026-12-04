jest.mock('../../xpert.service', () => ({ XpertService: class XpertService {} }))
import { Test } from '@nestjs/testing'
import { CommandBus } from '@nestjs/cqrs'
import { ConflictException, ForbiddenException } from '@nestjs/common'
import { IsNull } from 'typeorm'
import { XpertService } from '../../xpert.service'
import { XpertArchiveCommand } from '../archive.command'
import { XpertArchiveHandler } from './archive.handler'
import { Xpert } from '../../xpert.entity'

describe('Shared Assistant archive', () => {
    async function fixture() {
        const source = Object.assign(new Xpert(), {
            id: 'current',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'workspace',
            type: 'agent',
            slug: 'shared',
            active: true,
            publishAt: new Date(),
            graph: { nodes: [], connections: [] }
        })
        const versions = [source, { ...source, id: 'old' }]
        const repository = { find: jest.fn(async () => versions), update: jest.fn() }
        const manager = { getRepository: jest.fn(() => repository), query: jest.fn() }
        const service = {
            assertCanAuthorById: jest.fn(),
            findOne: jest.fn(async () => source),
            repository: {
                manager: {
                    transaction: jest.fn(async (work: (value: typeof manager) => Promise<unknown>) => work(manager))
                }
            }
        }
        const commands = { execute: jest.fn() }
        const module = await Test.createTestingModule({
            providers: [
                XpertArchiveHandler,
                { provide: XpertService, useValue: service },
                { provide: CommandBus, useValue: commands }
            ]
        }).compile()
        return {
            handler: module.get(XpertArchiveHandler),
            module,
            source,
            versions,
            repository,
            manager,
            service,
            commands
        }
    }
    it('authorizes before any write or trigger side effect', async () => {
        const f = await fixture()
        f.service.assertCanAuthorById.mockRejectedValue(new ForbiddenException())
        await expect(f.handler.execute(new XpertArchiveCommand('current'))).rejects.toBeInstanceOf(ForbiddenException)
        expect(f.service.repository.manager.transaction).not.toHaveBeenCalled()
        expect(f.commands.execute).not.toHaveBeenCalled()
        await f.module.close()
    })
    it('archives all versions in the exact family and stops their triggers without deleting definitions', async () => {
        const f = await fixture()
        f.commands.execute.mockImplementation(async (command) => {
            expect(f.repository.update).toHaveBeenCalledWith(
                { tenantId: 'tenant', organizationId: 'org', workspaceId: 'workspace', type: 'agent', slug: 'shared' },
                { active: false }
            )
            expect(command.xpert.active).toBe(false)
            expect(command.xpert.graph.nodes).toEqual([])
            expect(command.options.previousGraph).toBe(f.source.graph)
            expect(command.options.strict).toBe(true)
        })
        await expect(f.handler.execute(new XpertArchiveCommand('current'))).resolves.toEqual({
            archived: true,
            triggerCleanupComplete: true
        })
        expect(f.commands.execute).toHaveBeenCalledTimes(2)
        expect(f.manager.query).toHaveBeenCalledWith(
            expect.stringContaining('pg_advisory_xact_lock'),
            expect.any(Array)
        )
        await f.module.close()
    })
    it('retains the archived state and reports cleanup failure, continuing with other versions', async () => {
        const f = await fixture()
        f.commands.execute.mockRejectedValueOnce(new Error('trigger offline'))
        await expect(f.handler.execute(new XpertArchiveCommand('current'))).resolves.toEqual({
            archived: true,
            triggerCleanupComplete: false
        })
        expect(f.repository.update).toHaveBeenCalledTimes(1)
        expect(f.commands.execute).toHaveBeenCalledTimes(2)
        await f.module.close()
    })
    it('does not race a committed publication that is still activating', async () => {
        const f = await fixture()
        f.source.options = { pendingPublication: { version: '2' } }
        await expect(f.handler.execute(new XpertArchiveCommand('current'))).rejects.toBeInstanceOf(ConflictException)
        expect(f.repository.update).not.toHaveBeenCalled()
        expect(f.commands.execute).not.toHaveBeenCalled()
        await f.module.close()
    })
    it('does not match unrelated families when a legacy Assistant has no slug or scope', async () => {
        const f = await fixture()
        f.source.slug = null
        f.source.workspaceId = null
        f.source.organizationId = null
        await f.handler.execute(new XpertArchiveCommand('current'))
        expect(f.repository.update).toHaveBeenCalledWith(
            { tenantId: 'tenant', organizationId: IsNull(), workspaceId: IsNull(), type: 'agent', id: 'current' },
            { active: false }
        )
        await f.module.close()
    })
})
