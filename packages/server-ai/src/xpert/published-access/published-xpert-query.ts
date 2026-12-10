import type { Repository, SelectQueryBuilder } from 'typeorm'
import type { Xpert } from '../xpert.entity'

// ACL expressions inflate PostgreSQL's cost estimate even for small catalogs.
// JIT compilation can dominate these short reads; keep its override transaction-local.
export async function executePublishedXpertQuery<Result>(
    repository: Repository<Xpert>,
    query: SelectQueryBuilder<Xpert>,
    read: (query: SelectQueryBuilder<Xpert>) => Promise<Result>
): Promise<Result> {
    if (repository.manager.connection.options.type !== 'postgres') return read(query)

    return repository.manager.transaction(async (manager) => {
        const [{ jit }] = await manager.query<{ jit: string }[]>('SHOW jit')
        await manager.query('SET LOCAL jit = off')
        const result = await read(query.clone().setQueryRunner(manager.queryRunner!))
        // A nested transaction releases a savepoint, so restore the caller's setting
        // explicitly on success. On failure, rollback restores it without another query.
        await manager.query("SELECT set_config('jit', $1, true)", [jit])
        return result
    })
}
