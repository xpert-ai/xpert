import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { ListAssistantAppointmentsQuery } from '../index'
import { AssistantAppointmentService } from '../../assistant-appointment.service'

@QueryHandler(ListAssistantAppointmentsQuery)
export class ListAssistantAppointmentsHandler implements IQueryHandler<ListAssistantAppointmentsQuery> {
    constructor(private readonly appointments: AssistantAppointmentService) {}
    execute({ scope }: ListAssistantAppointmentsQuery) {
        return this.appointments.list(scope)
    }
}
