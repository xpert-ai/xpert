import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { ListStandaloneAssistantViewGrantsQuery, type EffectiveStandaloneAssistantViewGrant } from '../index'
import { AssistantAppointmentService } from '../../assistant-appointment.service'

@QueryHandler(ListStandaloneAssistantViewGrantsQuery)
export class ListStandaloneAssistantViewGrantsHandler implements IQueryHandler<
    ListStandaloneAssistantViewGrantsQuery,
    EffectiveStandaloneAssistantViewGrant[]
> {
    constructor(private readonly appointments: AssistantAppointmentService) {}

    async execute({ scope }: ListStandaloneAssistantViewGrantsQuery): Promise<EffectiveStandaloneAssistantViewGrant[]> {
        const apps = this.appointments.applicationsForScope(scope)
        if (!apps.length) return []

        // A published role appointment remains authoritative for the same Assistant.
        // Other Assistants in the same application may still have managed appointments
        // while this standalone Assistant is authorized directly.
        const activeTerms = await this.appointments.list({ ...scope })
        if (activeTerms.some((term) => term.xpertId === scope.xpertId)) return []

        const rows = await this.appointments.readyInstallationsForScope(scope, apps)
        const result: EffectiveStandaloneAssistantViewGrant[] = []
        for (const row of rows) {
            const resolved = apps.find((item) => item.application.appName === row.appName)
            const suite = resolved?.application.config.assistantSuite
            const member = suite?.standaloneAssistants?.find(
                (item) => row.resourceRefs?.['role:' + item.key] === scope.xpertId
            )
            if (!resolved || !member) continue

            const eligible = await this.appointments.resolvePublishedRoles(resolved, row, scope.xpertId)
            const role = eligible.get(scope.xpertId)?.find((item) => item.key === member.key)
            if (!role) continue

            result.push({
                pluginName: row.pluginName,
                appName: row.appName,
                roleKey: role.key,
                access: role.access,
                xpertId: scope.xpertId,
                installationId: row.id
            })
        }
        return result
    }
}
