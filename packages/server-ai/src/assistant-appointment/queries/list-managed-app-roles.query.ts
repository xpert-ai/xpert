import type { IQuery } from '@nestjs/cqrs'

/** Declared resource limits in the current plugin scope, including applications without any active appointment. */
export class ListManagedAppRolesQuery implements IQuery {
    constructor(readonly scope: { tenantId: string; organizationId: string; pluginName: string }) {}
}
