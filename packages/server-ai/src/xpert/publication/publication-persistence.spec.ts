jest.mock('../xpert.entity', () => ({ Xpert: class Xpert {} }))
jest.mock('../../xpert-agent/xpert-agent.entity', () => ({ XpertAgent: class XpertAgent {} }))
jest.mock('../../xpert-workspace/workspace-access.service', () => ({
    XpertWorkspaceAccessService: class XpertWorkspaceAccessService {}
}))
jest.mock('../../shared/tag-associations', () => ({ assertValidTagAssociations: jest.fn() }))
import { ConflictException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { Xpert } from '../xpert.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertPublicationPersistence } from './publication-persistence'

describe('Publication and archive concurrency', () => {
    it('rejects a publication prepared before archival, while allowing unchanged legacy availability', async () => {
        const snapshot = Object.assign(new Xpert(), { id: 'assistant', tenantId: 'tenant', active: true, version: '1' })
        const repository = { findOne: jest.fn(async () => ({ ...snapshot, active: false })) }
        const manager = { getRepository: () => repository, query: jest.fn() }
        const database = { transaction: async (write: (value: typeof manager) => Promise<unknown>) => write(manager) }
        const module = await Test.createTestingModule({
            providers: [
                XpertPublicationPersistence,
                { provide: DataSource, useValue: database },
                { provide: XpertWorkspaceAccessService, useValue: { assertCanAuthor: jest.fn() } }
            ]
        }).compile()
        const persistence = module.get(XpertPublicationPersistence)
        const write = jest.fn(async () => 'written')
        await expect(persistence.run(snapshot, write)).rejects.toBeInstanceOf(ConflictException)
        expect(write).not.toHaveBeenCalled()
        snapshot.active = undefined
        repository.findOne.mockResolvedValue({ ...snapshot, active: null })
        await expect(persistence.run(snapshot, write)).resolves.toBe('written')
        expect(write).toHaveBeenCalledTimes(1)
        await module.close()
    })
})
