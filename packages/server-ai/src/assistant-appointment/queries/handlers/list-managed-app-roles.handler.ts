import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { ListManagedAppRolesQuery } from '../index'
import { AssistantAppointmentService } from '../../assistant-appointment.service'

@QueryHandler(ListManagedAppRolesQuery)
export class ListManagedAppRolesHandler implements IQueryHandler<ListManagedAppRolesQuery> {
    constructor(private readonly appointments: AssistantAppointmentService) {}
    async execute({ scope }: ListManagedAppRolesQuery) {
        return this.appointments.managed(scope)
    }
}
