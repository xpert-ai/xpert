import type { QueryBus } from '@nestjs/cqrs'
import type { XpertAppRoleDefinition, XpertResolvedViewHostContext, XpertResolvedViewAccess } from '@xpert-ai/contracts'
import type { ViewGrants } from '@xpert-ai/server-core'
import {
    ListAssistantAppointmentsQuery,
    ListManagedAppRolesQuery,
    type EffectiveAppointment
} from '../../assistant-appointment/queries/index'

/** Only a unique active appointment may open a declared View, including when there are no other appointments. */
export async function agentViewGrants(
    bus: Pick<QueryBus, 'execute'>,
    context: Pick<XpertResolvedViewHostContext, 'tenantId' | 'organizationId' | 'hostId' | 'hostType'>,
    pluginName: string,
    providerKey: string
): Promise<ViewGrants> {
    const { tenantId, organizationId, hostId, hostType } = context
    const scope = { tenantId, organizationId: organizationId ?? '', pluginName }
    const roles = await bus.execute<ListManagedAppRolesQuery, readonly XpertAppRoleDefinition[]>(
        new ListManagedAppRolesQuery(scope)
    )
    const grants = new Map<string, XpertResolvedViewAccess | null>()
    for (const role of roles) {
        for (const view of role.access.views) {
            if (view.viewKey.startsWith(providerKey + '__')) grants.set(view.viewKey, null)
        }
    }
    if (!grants.size || hostType !== 'agent' || !organizationId) return grants
    const appointments = await bus.execute<ListAssistantAppointmentsQuery, EffectiveAppointment[]>(
        new ListAssistantAppointmentsQuery({ ...scope, xpertId: hostId })
    )
    const matched = new Set<string>()
    for (const term of appointments) {
        if (term.pluginName !== pluginName || term.xpertId !== hostId) continue
        const { landing, views } = term.access
        for (const { viewKey, pages } of views) {
            if (!grants.has(viewKey) || !pages.length) continue
            const landingPage =
                landing?.viewKey === viewKey && pages.some((p) => p.pageKey === landing.pageKey)
                    ? landing.pageKey
                    : undefined
            grants.set(
                viewKey,
                matched.has(viewKey) ? null : { appName: term.appName, roleKey: term.roleKey, pages, landingPage }
            )
            matched.add(viewKey)
        }
    }
    return grants
}
