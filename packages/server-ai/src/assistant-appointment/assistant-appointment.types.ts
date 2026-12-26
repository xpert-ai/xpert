import type { XpertAppRoleAccess, XpertResolvedAppRole } from '@xpert-ai/contracts'

/** Trusted tenant and organization scope used by appointment-domain operations. */
export type AssistantApplicationScope = {
    readonly tenantId: string
    readonly organizationId: string
    readonly pluginName: string
}

/** Appointment lookup scope, optionally narrowed to one installed App or Assistant. */
export type AssistantAppointmentScope = AssistantApplicationScope & {
    readonly appName?: string
    readonly xpertId?: string
}

/** Scope for resolving an independently published Assistant's direct View grants. */
export type StandaloneAssistantViewGrantScope = AssistantApplicationScope & {
    readonly xpertId: string
}

/** Verified appointment returned by the appointment domain. */
export type EffectiveAppointment = XpertResolvedAppRole & {
    readonly xpertId: string
    readonly installationId: string
}

/** Effective View access declared for an installed standalone Assistant. */
export type EffectiveStandaloneAssistantViewGrant = {
    readonly pluginName: string
    readonly appName: string
    readonly roleKey: string
    readonly access: XpertAppRoleAccess
    readonly xpertId: string
    readonly installationId: string
}
