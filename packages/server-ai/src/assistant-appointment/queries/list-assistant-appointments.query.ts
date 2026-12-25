import type { IQuery } from '@nestjs/cqrs'
import type { AssistantAppointmentScope } from '../assistant-appointment.types'

export type { EffectiveAppointment } from '../assistant-appointment.types'

/** Current verified appointments in a trusted organization scope, filtered by Assistant or installed application. */
export class ListAssistantAppointmentsQuery implements IQuery {
    constructor(readonly scope: AssistantAppointmentScope) {}
}
