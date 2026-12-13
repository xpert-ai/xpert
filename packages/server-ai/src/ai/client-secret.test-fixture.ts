import type { QueryBus } from '@nestjs/cqrs'
import type { UserService } from '@xpert-ai/server-core'
import type { DataSource } from 'typeorm'
import { ResolveClientSecretPrincipalHandler } from './queries/handlers/resolve-client-secret-principal.handler'

/** Exercise the domain resolver without bootstrapping Nest for each strategy fixture. */
export function clientSecretQueries(users: Pick<UserService, 'findOneByIdWithinTenant'>, database?: DataSource) {
    const handler = new ResolveClientSecretPrincipalHandler(users as UserService, database, {} as QueryBus)
    return { execute: handler.execute.bind(handler) } as QueryBus
}
