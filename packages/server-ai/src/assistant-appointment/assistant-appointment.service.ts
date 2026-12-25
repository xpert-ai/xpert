import { ApplicationRoleSharingService } from '../plugin-resource/role-sharing/role-sharing.service'
import type { SharingInput } from '../plugin-resource/role-sharing/role-sharing.schema'
import { Injectable, Inject } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import {
    getPluginApplicationScopes,
    LanguagesEnum,
    PLUGIN_APPLICATION_INSTALLATION_STATUS as Status,
    type PluginApplicationDetail,
    type XpertAppRoleDefinition
} from '@xpert-ai/contracts'
import { AgentMiddlewareRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { LOADED_PLUGINS, normalizePluginName, type LoadedPluginRecord } from '@xpert-ai/server-core'
import type {
    AssistantAppointmentScope,
    AssistantApplicationScope,
    EffectiveAppointment
} from './assistant-appointment.types'
import { In, IsNull, Not, Repository, type EntityManager } from 'typeorm'
import { Xpert } from '../xpert/xpert.entity'
import { XpertTemplateService } from '../xpert-template/xpert-template.service'
import { parseCapabilityTemplateDraft } from '../xpert-template/capabilities/template-draft'
import { effectiveLoadedPlugins } from '../plugin-resource/catalog/effective-loaded-plugins'
import { PluginApplicationInstallation } from '../plugin-resource/plugin-application-installation.entity'
import { applicationSuiteAssistants } from '../plugin-resource/application-suite/plugin-application-suite'
import { loadedApplications, type ResolvedApplication } from '../plugin-resource/application/loaded-applications'
import { applicationAssistantWorkspace } from '../plugin-resource/application/application-assistant-workspace'
import {
    appointmentConflict,
    assistantRows,
    planAssignments,
    supportsAssignments,
    type Assignments,
    type Eligibility
} from './assistant-appointment-policy'
import { AssistantAppointment } from './assistant-appointment.entity'
import { installationBoundary } from '../plugin-resource/application/application-scope'
import { serviceApplicationScopeAllows } from '../shared/service-operation'
import { eligibleAppRoles } from '../plugin-resource/application/assistant-role-eligibility'

type Scope = AssistantApplicationScope
type Application = PluginApplicationInstallation

function termScope(row: Application) {
    return { tenantId: row.tenantId, organizationId: row.organizationId, installationId: row.id, endsAt: IsNull() }
}

function sourceOf(resolved: ResolvedApplication, organizationId: string) {
    if (resolved.source !== 'native') throw appointmentConflict()
    return {
        organizationId,
        pluginName: resolved.application.pluginName,
        scopeKey: resolved.plugin.scopeKey ?? resolved.plugin.organizationId
    }
}

@Injectable()
export class AssistantAppointmentService {
    @Inject(ApplicationRoleSharingService)
    private readonly roleSharing: ApplicationRoleSharingService

    constructor(
        @InjectRepository(PluginApplicationInstallation) private readonly installations: Repository<Application>,
        @Inject(LOADED_PLUGINS) private readonly plugins: LoadedPluginRecord[],
        private readonly registry: AgentMiddlewareRegistry,
        private readonly templates: XpertTemplateService
    ) {}

    applicationsForScope(scope: Scope) {
        if (
            scope.tenantId !== RequestContext.currentTenantId() ||
            (scope.organizationId ?? '') !== (RequestContext.getOrganizationId() ?? '') ||
            !scope.pluginName
        )
            throw appointmentConflict()
        const plugins = effectiveLoadedPlugins(this.plugins).filter(
            (plugin) =>
                normalizePluginName(plugin.packageName ?? plugin.name ?? plugin.instance?.meta?.name ?? '') ===
                scope.pluginName
        )
        return loadedApplications(plugins, 'organization', false).filter(
            ({ application, appRoles, personalProjectRoles }) =>
                appRoles?.length &&
                (personalProjectRoles || getPluginApplicationScopes(application.config.scope).includes('organization'))
        )
    }

    managed(scope: Scope): readonly XpertAppRoleDefinition[] {
        return this.applicationsForScope(scope).flatMap((app) => app.appRoles)
    }

    async readyInstallationsForScope(scope: Scope, apps: readonly ResolvedApplication[]): Promise<Application[]> {
        const userId = RequestContext.currentUserId()
        const where = apps.flatMap(({ application, personalProjectRoles }) => {
            const base = {
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                pluginName: scope.pluginName,
                appName: application.appName,
                status: Status.READY
            }
            return [
                ...(getPluginApplicationScopes(application.config.scope).includes('organization')
                    ? [{ ...base, ...installationBoundary(scope.organizationId) }]
                    : []),
                ...(personalProjectRoles &&
                userId &&
                serviceApplicationScopeAllows({ ...application, scope: 'personal' })
                    ? [{ ...base, ...installationBoundary(scope.organizationId, userId) }]
                    : [])
            ]
        })
        if (!where.length) return []
        return this.installations.findBy(where)
    }

    async resolvePublishedRoles(
        resolved: ResolvedApplication,
        row: Application,
        onlyId?: string
    ): Promise<Eligibility> {
        return this.published(this.installations.manager, resolved, row, onlyId)
    }

    async list(scope: AssistantAppointmentScope): Promise<EffectiveAppointment[]> {
        if (!scope.tenantId || !scope.organizationId || (!scope.xpertId && !scope.appName)) return []
        const apps = this.applicationsForScope(scope).filter(
            (item) => !scope.appName || item.application.appName === scope.appName
        )
        if (!apps.length) return []
        const rows = await this.readyInstallationsForScope(scope, apps)
        const result: EffectiveAppointment[] = []
        for (const row of rows) {
            const active = await this.installations.manager.findBy(AssistantAppointment, {
                ...termScope(row),
                ...(scope.xpertId ? { xpertId: scope.xpertId } : {})
            })
            if (!active.length) continue
            const resolved = apps.find((item) => item.application.appName === row.appName)
            const eligible = await this.published(this.installations.manager, resolved, row, scope.xpertId)
            for (const term of active) {
                const role = eligible.get(term.xpertId)?.find((item) => item.key === term.roleKey)
                if (!role || term.startsAt.getTime() > Date.now()) continue
                result.push({
                    pluginName: row.pluginName,
                    appName: row.appName,
                    roleKey: role.key,
                    appointmentId: term.id,
                    access: role.access,
                    xpertId: term.xpertId,
                    installationId: row.id
                })
            }
        }
        return result
    }

    private async published(manager: EntityManager, resolved: ResolvedApplication, row: Application, onlyId?: string) {
        const members = assistantRows(resolved, row).filter(
            (member) => member.xpertId && (!onlyId || member.xpertId === onlyId)
        )
        const eligible: Eligibility = new Map()
        if (!members.length || new Set(members.map((member) => member.xpertId)).size !== members.length) return eligible
        const source = sourceOf(resolved, row.organizationId)
        const assistants = await manager.find(Xpert, {
            where: {
                tenantId: row.tenantId,
                organizationId: row.organizationId,
                id: In(members.map((member) => member.xpertId)),
                latest: true,
                publishAt: Not(IsNull())
            },
            relations: ['agent']
        })
        const suite = resolved.application.config.assistantSuite
        for (const assistant of assistants) {
            const member = members.find((item) => item.xpertId === assistant.id)
            const origin = assistant.options?.templateSource
            if (
                !member ||
                assistant.active === false ||
                !assistant.workspaceId ||
                applicationAssistantWorkspace(row, assistant.id) !== assistant.workspaceId ||
                origin?.pluginName !== row.pluginName ||
                origin.templateKey !== member.templateKey
            )
                continue
            if (suite) {
                const expected =
                    member.role === 'primary'
                        ? suite.coordinatorAgentKey
                        : applicationSuiteAssistants(suite).find(
                              (item) =>
                                  member.key.split(':').slice(2).join(':') === item.key &&
                                  item.templateKey === member.templateKey
                          )?.primaryAgentKey
                if (!expected || assistant.agent?.key !== expected) continue
            }
            eligible.set(assistant.id, eligibleAppRoles(this.registry, source, assistant, resolved.appRoles))
        }
        return eligible
    }

    async form(
        resolved: ResolvedApplication,
        row?: Application | null
    ): Promise<Pick<PluginApplicationDetail, 'roleAssignments' | 'roleChoices'>> {
        const roleChoices: PluginApplicationDetail['roleChoices'] = {}
        const roleAssignments: Assignments = {}
        const organizationId = RequestContext.getOrganizationId()
        const source = sourceOf(resolved, organizationId)
        const terms = row ? await this.installations.manager.findBy(AssistantAppointment, termScope(row)) : []
        const eligible = row
            ? await this.published(this.installations.manager, resolved, row)
            : new Map<string, readonly XpertAppRoleDefinition[]>()
        for (const member of assistantRows(resolved, row)) {
            const current = terms.find((term) => term.xpertId === member.xpertId)
            let roleKey = current?.roleKey ?? null
            let choices: readonly XpertAppRoleDefinition[] = eligible.get(member.xpertId) ?? []
            if (!member.xpertId) {
                const template = await this.templates.getTemplateDetail(
                    source.pluginName + ':' + member.templateKey,
                    (RequestContext.getLanguageCode() as LanguagesEnum) || LanguagesEnum.English
                )
                if (template.pluginName === source.pluginName && template.export_data) {
                    const draft = parseCapabilityTemplateDraft(template.export_data)
                    choices = eligibleAppRoles(
                        this.registry,
                        source,
                        { ...draft.team, graph: draft },
                        resolved.appRoles
                    )
                    const suggested = choices.filter((choice) =>
                        draft.team.options?.suggestedAppRoles?.some(
                            (ref) =>
                                ref.pluginName === source.pluginName &&
                                ref.appName === resolved.application.appName &&
                                ref.roleKey === choice.key
                        )
                    )
                    if (suggested.length === 1 && row?.status !== Status.READY) roleKey = suggested[0].key
                }
            }
            roleChoices[member.key] = choices.map(({ key, title }) => ({ key, title }))
            roleAssignments[member.key] = { roleKey, appointmentId: current?.id ?? null }
        }
        return { roleChoices, roleAssignments }
    }

    /** Serialize configuration writes across workers. Commit readiness and new terms together on first provision. */
    async save(
        resolved: ResolvedApplication,
        row: Application,
        input: Assignments,
        initialize = false,
        sharing?: SharingInput,
        beforeReady?: (manager: EntityManager) => Promise<void>
    ) {
        const userId = RequestContext.currentUserId()
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        if (
            !userId ||
            !tenantId ||
            !organizationId ||
            row.tenantId !== tenantId ||
            row.organizationId !== organizationId ||
            row.status !== Status.READY ||
            !supportsAssignments(resolved) ||
            (sharing && row.declaredScope !== 'organization') ||
            row.declaredScope !== resolved.application.scope ||
            (row.declaredScope === 'personal' &&
                (row.ownerUserId !== userId || !serviceApplicationScopeAllows(resolved.application)))
        )
            throw appointmentConflict()
        const boundary = installationBoundary(organizationId, row.declaredScope === 'personal' ? userId : undefined)
        if (row.scopeKey !== boundary.scopeKey) throw appointmentConflict()
        await this.installations.manager.transaction(async (manager) => {
            const stored = await manager.findOne(PluginApplicationInstallation, {
                where: {
                    id: row.id,
                    tenantId,
                    organizationId,
                    ...boundary,
                    appName: resolved.application.appName,
                    pluginName: resolved.application.pluginName
                },
                select: {
                    id: true,
                    status: true,
                    operationId: true,
                    tenantId: true,
                    organizationId: true,
                    ownerUserId: true,
                    declaredScope: true,
                    scopeKey: true,
                    pluginName: true,
                    appName: true,
                    workspaceId: true,
                    xpertId: true,
                    resourceRefs: true,
                    roleSharing: true
                },
                lock: { mode: 'pessimistic_write' }
            })
            if (
                !stored ||
                (initialize
                    ? stored.status !== Status.INITIALIZING || stored.operationId !== row.operationId
                    : stored.status !== Status.READY)
            )
                throw appointmentConflict()
            const target = initialize ? row : stored
            const scope = termScope(target)
            const current = await manager.findBy(AssistantAppointment, scope)
            const eligible = await this.published(manager, resolved, target)
            const { start, end } = planAssignments(resolved, target, input, current, eligible)
            if (sharing || (stored.roleSharing && end.length)) {
                await this.roleSharing.apply(
                    manager,
                    resolved,
                    target,
                    input,
                    end.map((term) => term.xpertId),
                    sharing,
                    stored.roleSharing ?? {}
                )
            }
            const now = new Date()
            if (end.length) {
                const result = await manager.update(
                    AssistantAppointment,
                    { ...scope, id: In(end.map((item) => item.id)) },
                    { endsAt: now, updatedById: userId }
                )
                if (result.affected !== end.length) throw appointmentConflict()
            }
            if (start.length)
                await manager.insert(
                    AssistantAppointment,
                    start.map((term) => ({
                        tenantId,
                        organizationId,
                        installationId: target.id,
                        ...term,
                        startsAt: now,
                        endsAt: null,
                        createdById: userId,
                        updatedById: userId
                    }))
                )
            if (initialize) {
                await beforeReady?.(manager)
                await manager.save(PluginApplicationInstallation, target)
            }
        })
    }
}
