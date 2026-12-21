import {
    projectPipelineKeySchema,
    type PluginApplicationInitializeInput,
    type XpertAppRoleDefinition
} from '@xpert-ai/contracts'
import { BadRequestException, ConflictException } from '@nestjs/common'
import { t } from 'i18next'
import type { AssistantAppointment } from './assistant-appointment.entity'
import type { ResolvedApplication } from '../plugin-resource/application/loaded-applications'
import { applicationComposition } from '../plugin-resource/application/plugin-application-composition'
import type { PluginApplicationInstallation } from '../plugin-resource/plugin-application-installation.entity'

export type Assignments = NonNullable<PluginApplicationInitializeInput['roleAssignments']>
export type Eligibility = Map<string, readonly XpertAppRoleDefinition[]>

export function appointmentConflict() {
    return new ConflictException(
        t('server-ai:Error.ApplicationAppointmentChanged', {
            defaultValue: 'Assistant assignments have changed. Refresh the application settings before saving.'
        })
    )
}

function invalid() {
    return new BadRequestException(
        t('server-ai:Error.ApplicationAssignmentInvalid', {
            defaultValue: 'Confirm all Assistant assignments and ensure the selected responsibilities are available.'
        })
    )
}

export function assistantRows(resolved: ResolvedApplication, installation?: PluginApplicationInstallation | null) {
    return applicationComposition(resolved.application)
        .filter((row) => row.kind === 'assistant')
        .map((row) => ({
            ...row,
            xpertId:
                row.role === 'primary'
                    ? installation?.xpertId
                    : installation?.resourceRefs?.['role:' + row.key.split(':').slice(2).join(':')]
        }))
}

export function supportsAssignments(resolved: ResolvedApplication) {
    return (
        !!resolved.appRoles?.length &&
        (resolved.application.scope === 'organization' ||
            (resolved.application.scope === 'personal' && resolved.personalProjectRoles === true))
    )
}

export function checkAssignmentInput(resolved: ResolvedApplication, input: Assignments | undefined, initial: boolean) {
    const definitions = resolved.appRoles ?? []
    if (!supportsAssignments(resolved)) {
        if (input !== undefined) throw invalid()
        return
    }
    // Older personal installation clients can still initialize without assigning any roles.
    if (input === undefined && (!initial || resolved.application.scope === 'personal')) return
    const keys = assistantRows(resolved).map((row) => row.key)
    const roleKeys = new Set(definitions.map((role) => role.key))
    if (
        !input ||
        roleKeys.size !== definitions.length ||
        definitions.some((role) => !projectPipelineKeySchema.safeParse(role.key).success) ||
        keys.length !== Object.keys(input).length ||
        keys.some(
            (key) =>
                !Object.prototype.hasOwnProperty.call(input, key) ||
                (input[key].roleKey !== null && !roleKeys.has(input[key].roleKey))
        )
    )
        throw invalid()
}

/** Check the complete submitted revision before planning any changes. Unavailable assignments remain removable. */
export function planAssignments(
    resolved: ResolvedApplication,
    installation: PluginApplicationInstallation,
    input: Assignments,
    current: readonly AssistantAppointment[],
    eligible: Eligibility
) {
    checkAssignmentInput(resolved, input, true)
    const previous = new Map(current.map((term) => [term.xpertId, term]))
    const end: AssistantAppointment[] = []
    const start: { xpertId: string; roleKey: string }[] = []
    const seen = new Set<string>()
    for (const { key, xpertId } of assistantRows(resolved, installation)) {
        if (!xpertId || seen.has(xpertId)) throw invalid()
        seen.add(xpertId)
        const active = previous.get(xpertId)
        const { appointmentId, roleKey } = input[key]
        if ((active?.id ?? null) !== appointmentId) throw appointmentConflict()
        if (roleKey !== null && !eligible.get(xpertId)?.some((role) => role.key === roleKey)) throw invalid()
        if ((active?.roleKey ?? null) === roleKey) continue
        if (active) end.push(active)
        if (roleKey !== null) start.push({ xpertId, roleKey })
    }
    // An application update may have removed members. Their stale terms must not be revived.
    for (const term of current) if (!seen.has(term.xpertId)) end.push(term)
    return { end, start }
}
