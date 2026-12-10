import type { EntityManager, Repository, SelectQueryBuilder } from 'typeorm'
import type { Xpert } from '../xpert.entity'
import { executePublishedXpertQuery } from './published-xpert-query'

function fixture(jit = 'on', type = 'postgres') {
    const runner = {}
    const manager = {
        connection: { options: { type } },
        queryRunner: runner,
        query: jest.fn().mockResolvedValue([{ jit }]),
        transaction: jest.fn((read: (manager: EntityManager) => Promise<unknown>) =>
            read(manager as unknown as EntityManager)
        )
    }
    const scoped = { setQueryRunner: jest.fn().mockReturnThis() }
    const query = { clone: jest.fn().mockReturnValue(scoped) }
    const repository = { manager } as unknown as Repository<Xpert>
    const builder = query as unknown as SelectQueryBuilder<Xpert>
    return { manager, runner, scoped, query, repository, builder }
}

describe('Published Assistant query execution', () => {
    it.each(['on', 'off'])(
        'restores %s for the enclosing transaction and leaves the original builder untouched',
        async (jit) => {
            const f = fixture(jit)
            const rows = [{ id: 'accessible' }]
            const read = jest.fn(async (query) => {
                expect(query).toBe(f.scoped)
                expect(f.manager.query.mock.calls).toEqual([['SHOW jit'], ['SET LOCAL jit = off']])
                return rows
            })

            await expect(executePublishedXpertQuery(f.repository, f.builder, read)).resolves.toBe(rows)
            expect(f.manager.transaction).toHaveBeenCalledTimes(1)
            expect(f.scoped.setQueryRunner).toHaveBeenCalledWith(f.runner)
            expect(f.query.clone).toHaveBeenCalledTimes(1)
            expect(f.manager.query).toHaveBeenLastCalledWith("SELECT set_config('jit', $1, true)", [jit])
        }
    )

    it('propagates the original query failure to transaction rollback without retrying an aborted transaction', async () => {
        const f = fixture()
        const error = new Error('authorization query failed')
        const read = jest.fn().mockRejectedValue(error)
        await expect(executePublishedXpertQuery(f.repository, f.builder, read)).rejects.toBe(error)
        expect(read).toHaveBeenCalledTimes(1)
        expect(f.manager.query).toHaveBeenCalledTimes(2)
    })

    it('does not run the read when setup fails', async () => {
        const f = fixture()
        const error = new Error('connection lost')
        f.manager.query.mockRejectedValueOnce(error)
        const read = jest.fn()
        await expect(executePublishedXpertQuery(f.repository, f.builder, read)).rejects.toBe(error)
        expect(read).not.toHaveBeenCalled()
    })

    it('rejects when setting restoration fails so the transaction is rolled back', async () => {
        const f = fixture()
        const error = new Error('restore failed')
        f.manager.query
            .mockResolvedValueOnce([{ jit: 'on' }])
            .mockResolvedValueOnce([])
            .mockRejectedValueOnce(error)
        await expect(executePublishedXpertQuery(f.repository, f.builder, async () => [])).rejects.toBe(error)
    })

    it('leaves non-PostgreSQL query execution unchanged', async () => {
        const f = fixture('on', 'sqlite')
        const read = jest.fn().mockResolvedValue(2)
        await expect(executePublishedXpertQuery(f.repository, f.builder, read)).resolves.toBe(2)
        expect(read).toHaveBeenCalledWith(f.builder)
        expect(f.manager.transaction).not.toHaveBeenCalled()
        expect(f.query.clone).not.toHaveBeenCalled()
    })
})
