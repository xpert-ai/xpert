import type { IQuery } from '@nestjs/cqrs'
import type { XpertResolvedAppRole } from '@xpert-ai/contracts'

/** Verified appointment for internal use, before applying caller and resource permissions. */
export type EffectiveAppointment = XpertResolvedAppRole & {
    readonly xpertId: string
    readonly installationId: string
}

/** Current verified appointments in a trusted organization scope, filtered by Assistant or installed application. */
export class ListAssistantAppointmentsQuery implements IQuery {
    constructor(
        readonly scope: {
            tenantId: string
            organizationId: string
            pluginName: string
            appName?: string
            xpertId?: string
        }
    ) {}
}
