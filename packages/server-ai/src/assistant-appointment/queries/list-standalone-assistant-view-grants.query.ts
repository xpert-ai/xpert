import type { IQuery } from '@nestjs/cqrs'
import type { StandaloneAssistantViewGrantScope } from '../assistant-appointment.types'

export type { EffectiveStandaloneAssistantViewGrant } from '../assistant-appointment.types'

/**
 * Lists effective direct App View grants for a published standalone Assistant.
 *
 * Use this query when a standalone Assistant must render an installed App View
 * without creating an appointment. The scope must come from trusted tenant,
 * organization and Assistant context supplied by the host.
 */
export class ListStandaloneAssistantViewGrantsQuery implements IQuery {
    constructor(readonly scope: StandaloneAssistantViewGrantScope) {}
}
