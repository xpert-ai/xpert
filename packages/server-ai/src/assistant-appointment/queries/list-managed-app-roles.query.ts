import type { IQuery } from '@nestjs/cqrs'
import type { AssistantApplicationScope } from '../assistant-appointment.types'

/** Declared resource limits in the current plugin scope, including applications without any active appointment. */
export class ListManagedAppRolesQuery implements IQuery {
    constructor(readonly scope: AssistantApplicationScope) {}
}
