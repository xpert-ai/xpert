import type { QueryBus } from '@nestjs/cqrs'
import type { XpertAppRoleDefinition, XpertResolvedViewHostContext, XpertResolvedViewAccess } from '@xpert-ai/contracts'
import type { ViewGrants } from '@xpert-ai/server-core'
import {
    ListAssistantAppointmentsQuery,
    ListManagedAppRolesQuery,
    ListStandaloneAssistantViewGrantsQuery,
    type EffectiveAppointment,
    type EffectiveStandaloneAssistantViewGrant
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
    if (hostType !== 'agent' || !organizationId) return grants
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

    const standalone = await bus.execute<
        ListStandaloneAssistantViewGrantsQuery,
        EffectiveStandaloneAssistantViewGrant[]
    >(new ListStandaloneAssistantViewGrantsQuery({ ...scope, xpertId: hostId }))
    for (const grant of standalone) {
        if (grant.pluginName !== pluginName || grant.xpertId !== hostId) continue
        const { landing, views } = grant.access
        for (const { viewKey, pages } of views) {
            // A standalone Assistant may be the only source of a View key. Seed
            // the map from its direct grant before applying the same ambiguity
            // handling used for managed appointments.
            if (!viewKey.startsWith(providerKey + '__') || !pages.length || matched.has(viewKey)) continue
            if (!grants.has(viewKey)) grants.set(viewKey, null)
            const landingPage =
                landing?.viewKey === viewKey && pages.some((p) => p.pageKey === landing.pageKey)
                    ? landing.pageKey
                    : undefined
            grants.set(viewKey, { appName: grant.appName, roleKey: grant.roleKey, pages, landingPage })
            matched.add(viewKey)
        }
    }
    return grants
}
