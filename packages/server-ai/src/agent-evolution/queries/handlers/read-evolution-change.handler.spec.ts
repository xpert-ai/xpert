import { CqrsModule, QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { ReadEvolutionChangeQuery } from '../index'
import { QueryHandlers } from './index'
import { EvolutionChangeStore } from '../../changes/change.store'

it('dispatches scoped lifecycle reads through the owning query handler and caller transaction', async () => {
    const read = jest.fn().mockResolvedValue({ changeId: 'EVO-fixture', status: 'preparing' })
    const module = await Test.createTestingModule({
        imports: [CqrsModule],
        providers: [...QueryHandlers, { provide: EvolutionChangeStore, useValue: { read } }]
    }).compile()
    try {
        await module.init()
        const manager = new DataSource({ type: 'postgres' }).manager
        const scope = { tenantId: 'tenant', organizationId: 'org' }
        expect(await module.get(QueryBus).execute(new ReadEvolutionChangeQuery(scope, 'EVO-fixture', manager))).toEqual(
            { changeId: 'EVO-fixture', status: 'preparing' }
        )
        expect(read).toHaveBeenCalledWith(manager, scope, 'EVO-fixture', false)
        await module.get(QueryBus).execute(new ReadEvolutionChangeQuery(scope, 'EVO-fixture', manager, true))
        expect(read).toHaveBeenLastCalledWith(manager, scope, 'EVO-fixture', true)
        read.mockRejectedValueOnce(new Error('Not found in this scope'))
        await expect(
            module
                .get(QueryBus)
                .execute(new ReadEvolutionChangeQuery({ ...scope, organizationId: 'other' }, 'EVO-fixture', manager))
        ).rejects.toThrow('Not found in this scope')
    } finally {
        await module.close()
    }
})
