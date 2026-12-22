import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository, type EntityManager } from 'typeorm'
import { pipelineHostCapabilities } from '../configuration/pipeline-host-profile'
import {
    checkProjectPipelineHostCompatibility,
    canReadProjectPipelineConfiguration,
    UserType,
    isProjectPipelineApplicable,
    projectSetupPreviewSchema,
    resolveI18nText,
    type ProjectSetupPreview,
    type ProjectSetupPreviewInput,
    type ProjectSetupNewPreviewInput,
    type ProjectPipelineEntryAssistant,
    type IXpert
} from '@xpert-ai/contracts'
import { ProjectPipelineContributionRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { normalizePluginName } from '@xpert-ai/server-core'
import { installationBoundary } from '../../../plugin-resource/application/application-scope'
import { PluginApplicationInstallation } from '../../../plugin-resource/plugin-application-installation.entity'
import { PublishedXpertAccessService } from '../../../xpert/published-access/index'
import { XpertProject } from '../../entities/project.entity'
import { XpertProjectXpertBindingService } from '../../services/project-xpert-binding.service'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { XpertProjectTypeService } from '../../services/project-type.service'
import { ProjectPipelineAppointmentsService } from '../runtime/pipeline-appointments.service'
import { pipelineDigest } from '../persistence/pipeline-identity'
import type { CreationDetails } from './setup-creation'
import { setupId, setupSelection, visibleAssistant } from './setup-selection'

export function setupActor() {
    const tenantId = RequestContext.currentTenantId(),
        organizationId = RequestContext.getOrganizationId(),
        userId = RequestContext.currentUserId()
    if (
        !tenantId ||
        !organizationId ||
        !userId ||
        RequestContext.currentApiPrincipal() ||
        RequestContext.currentUser()?.type !== UserType.USER
    )
        throw new ForbiddenException()
    return { tenantId, organizationId, userId }
}

@Injectable()
export class ProjectSetupPreviewService {
    constructor(
        @InjectRepository(XpertProject) readonly projects: Repository<XpertProject>,
        private readonly types: XpertProjectTypeService,
        private readonly access: XpertProjectAccessService,
        private readonly published: PublishedXpertAccessService,
        private readonly links: XpertProjectXpertBindingService,
        private readonly registry: ProjectPipelineContributionRegistry,
        private readonly appointments: ProjectPipelineAppointmentsService
    ) {}
    private async accessible(id: string, organizationId: string) {
        if (!id) return
        try {
            const original = await this.published.getAccessiblePublishedXpert(id, { relations: ['agent'] })
            const current = await this.links.resolveCurrent(original)
            if (
                current.id !== id ||
                !current.latest ||
                !current.publishAt ||
                current.active === false ||
                current.organizationId !== organizationId
            )
                return
            return current
        } catch (error) {
            if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error
        }
    }
    private async installations(
        manager: EntityManager,
        scope: { tenantId: string; organizationId: string; pluginName: string; appName: string },
        userId: string,
        declared: { assistant: ProjectPipelineEntryAssistant }[],
        installationId?: string,
        lock = false
    ) {
        const { organizationId } = scope
        const base = {
            ...scope,
            status: 'ready' as const,
            ...(installationId ? { id: installationId } : {})
        }
        const installs = await manager.find(PluginApplicationInstallation, {
            where: [
                { ...base, ...installationBoundary(organizationId) },
                { ...base, ...installationBoundary(organizationId, userId) }
            ],
            order: { id: 'ASC' },
            ...(lock ? { lock: { mode: 'pessimistic_read' as const } } : {})
        })
        // Match an exact published entry in the caller's installations. Never pick one by name or priority.
        const candidates = installs.map((installation) => {
            const installedId = (item: ProjectPipelineEntryAssistant) =>
                'primary' in item ? installation.xpertId : installation.resourceRefs?.['role:' + item.memberKey]
            const ids = declared.map((item) => installedId(item.assistant)).filter(Boolean)
            return { installation, installedId, ids }
        })
        return candidates
    }

    private targets(
        actor: ReturnType<typeof setupActor>,
        projectType: ProjectSetupPreviewInput['projectType'],
        pluginName: string,
        scopeKey?: string
    ) {
        const contributions = this.registry.listForActor(actor).filter((item) => {
            const source = this.registry.getSource(item)
            return (
                source.kind === 'plugin' &&
                normalizePluginName(source.pluginName) === pluginName &&
                source.scopeKey === scopeKey
            )
        })
        const lookup = (target: { contributionKey: string; templateRef: string }) => {
            const matches = contributions.filter((row) => row.key === target.contributionKey)
            if (matches.length !== 1) return
            const source = matches[0].configurations.find((c) => c.binding.templateRef === target.templateRef)
            const form = matches[0].forms?.find((f) => f.templateRef === target.templateRef)
            if (
                !source ||
                !form ||
                !isProjectPipelineApplicable(source.template, projectType) ||
                source.template.executionAuthority !== 'platform'
            )
                return
            if (
                !canReadProjectPipelineConfiguration(source, { protocol: 3 }, form) ||
                checkProjectPipelineHostCompatibility(source.template, source.binding, pipelineHostCapabilities())
                    .length
            )
                return
            return { source, form }
        }
        return lookup
    }

    /** Discovery grants no membership. Preview and commit re-resolve the exact entry under the actor's installation. */
    async options(projectType: ProjectSetupPreviewInput['projectType']) {
        const actor = setupActor()
        const { tenantId, organizationId } = actor
        const type = await this.types.resolve(projectType)
        const { pluginName, appName, setupDirectory: directory } = type
        const empty = { declared: false, installations: [] }
        if (!directory || !pluginName || !appName || type.binding.kind !== 'project') return empty
        const declared = directory.entrypoints.filter((item) => item.projectTypeKey === type.projectTypeKey)
        if (!declared.length) return empty
        const candidates = await this.installations(
            this.projects.manager,
            { tenantId, organizationId, pluginName, appName },
            actor.userId,
            declared
        )
        const lookup = this.targets(actor, projectType, pluginName, type.scopeKey)
        const installations = []
        for (const { installation, installedId, ids } of candidates) {
            if (new Set(ids).size !== ids.length) continue
            const entries = []
            for (const row of declared) {
                const id = installedId(row.assistant)
                if (!id || candidates.filter((c) => c.ids.includes(id)).length !== 1) continue
                const assistant = await this.accessible(id, organizationId)
                if (!assistant) continue
                entries.push({ ...visibleAssistant(assistant), sopKeys: row.sopKeys })
            }
            if (!entries.length) continue
            const scenarios = directory.scenarios.flatMap((scenario) => {
                const allowed = entries.filter((e) => e.sopKeys.includes(scenario.sopKey))
                const launcher = scenario.launchAssistant && installedId(scenario.launchAssistant)
                const entry = scenario.launchAssistant ? allowed.find((e) => e.xpertId === launcher) : allowed[0]
                if (!entry) return []
                const targets = scenario.targets.flatMap((target) => {
                    const match = lookup(target)
                    if (!match || match.form.runtimeSlots?.length) return []
                    return [{ ...target, title: match.source.template.title, version: match.source.template.version }]
                })
                if (!targets.length) return []
                return [
                    {
                        sopKey: scenario.sopKey,
                        title: scenario.title,
                        targets,
                        entries: (launcher ? [entry] : allowed).map(({ xpertId, title }) => ({ xpertId, title }))
                    }
                ]
            })
            if (scenarios.length) installations.push({ scope: installation.declaredScope, scenarios })
        }
        return { declared: true, installations }
    }

    async resolve(
        input: ProjectSetupPreviewInput | (ProjectSetupNewPreviewInput & CreationDetails),
        existingId?: string,
        transaction?: EntityManager
    ) {
        const actor = setupActor()
        const { tenantId, organizationId } = actor
        if (!!existingId === 'requestId' in input) throw new BadRequestException()
        const projectId = 'requestId' in input ? setupId(actor, input.requestId) : existingId!
        const manager = transaction ?? this.projects.manager
        const access = existingId ? await this.access.assertCanManage(existingId) : undefined
        const project = existingId
            ? await manager.findOneOrFail(XpertProject, {
                  where: { id: projectId, tenantId, organizationId },
                  relations: ['xperts']
              })
            : undefined
        const type = await this.types.resolve(input.projectType)
        if (
            project &&
            (project.applicationKey !== type.applicationKey || project.projectTypeKey !== type.projectTypeKey)
        )
            throw new ConflictException('PROJECT_SETUP_CONFLICT')
        const { pluginName, appName, setupDirectory: directory } = type
        const preview: ProjectSetupPreview = {
            projectId,
            entries: [],
            requiresInstallationLink: false,
            scenarios: [],
            slots: [],
            appointmentIds: {},
            existing: [],
            additions: [],
            issues: []
        }
        const additions: IXpert[] = []
        const result = (installationId?: string) => ({ preview, project, additions, installationId, type, actor })
        if (!directory || !pluginName || !appName || type.binding.kind !== 'project') return result()
        const declared = directory.entrypoints.filter((row) => row.projectTypeKey === type.projectTypeKey)
        if (!declared.length) return result()
        const scope = { tenantId, organizationId, pluginName, appName }
        const candidates = await this.installations(
            manager,
            scope,
            actor.userId,
            declared,
            project?.applicationInstallationId,
            !!transaction
        )
        const matches = candidates.filter(({ ids }) => !input.entryXpertId || ids.includes(input.entryXpertId))
        if (!matches.length) {
            preview.issues.push({
                code:
                    project?.applicationInstallationId && candidates.length
                        ? 'INSTALLATION_CONFLICT'
                        : 'INSTALLATION_UNRESOLVED'
            })
            return result()
        }
        const ids = matches.flatMap((match) => match.ids)
        if ((input.entryXpertId && matches.length !== 1) || new Set(ids).size !== ids.length) {
            preview.issues.push({ code: 'INSTALLATION_CONFLICT' })
            return result()
        }
        const visible = new Map<string, IXpert>()
        const load = async (items: string[]) => {
            const unique = [...new Set(items)].filter((id) => !visible.has(id)).sort()
            for (let i = 0; i < unique.length; i += 8) {
                const group = await Promise.all(unique.slice(i, i + 8).map((id) => this.accessible(id, organizationId)))
                for (const x of group) if (x) visible.set(x.id, x)
            }
        }
        await load(ids)
        preview.entries = Array.from(visible.values(), visibleAssistant)
        if (!preview.entries.length) return result()
        preview.installationLabel = resolveI18nText(type.applicationTitle) ?? appName
        preview.requiresInstallationLink = !!project && !project.applicationInstallationId
        if (preview.requiresInstallationLink && access.role !== 'owner') {
            preview.issues.push({ code: 'INSTALLATION_UNRESOLVED' })
            return result()
        }
        if (!input.entryXpertId) return result()
        const { installation: install, installedId } = matches[0]
        const root = visible.get(input.entryXpertId)
        if (!root) {
            preview.issues.push({ code: 'INSTALLATION_UNRESOLVED' })
            return result()
        }
        const selected = declared.find((item) => installedId(item.assistant) === root.id)!
        const lookup = this.targets(actor, input.projectType, pluginName, type.scopeKey)
        preview.scenarios = directory.scenarios
            .filter((s) => selected.sopKeys.includes(s.sopKey))
            .map((s) => ({ ...s, targets: s.targets.filter((t) => !!lookup(t)) }))
        const choice = input.choice
        if (!choice) return result()
        const scenario = preview.scenarios.find(
            (s) =>
                s.sopKey === choice.sopKey &&
                s.targets.some(
                    (t) => t.contributionKey === choice.contributionKey && t.templateRef === choice.templateRef
                )
        )
        const target = scenario && lookup(choice)
        if (!target) {
            preview.issues.push({ code: 'TARGET_UNAVAILABLE' })
            return result()
        }
        const launch = visible.get(scenario.launchAssistant ? installedId(scenario.launchAssistant) : root.id)
        if (!launch) {
            preview.issues.push({ code: 'INSTALLATION_UNRESOLVED' })
            return result()
        }
        preview.launchAssistant = visibleAssistant(launch)
        const linked = (x: IXpert) => !!project && this.links.contains(project, x)
        const related: IXpert[] = []
        function add(x: IXpert) {
            if (related.some((y) => y.id === x.id)) return
            related.push(x)
            if (linked(x)) preview.existing.push(visibleAssistant(x))
            else {
                preview.additions.push(visibleAssistant(x))
                additions.push(x)
            }
        }
        const initial = project ? [root] : await this.links.resolveInitialMembers([root], actor)
        await load(initial.map((x) => x.id))
        if (initial.some((x) => !visible.has(x.id))) throw new ForbiddenException()
        initial.forEach(add)
        add(launch)
        const roles = new Set(
            Object.values(target.source.binding.executorBindings ?? {})
                .filter((item) => item.kind === 'assistant')
                .map((item) => item.roleKey)
        )
        const rows = await this.appointments.forInstallation(scope, install.id, roles)
        await load(rows.map((r) => r.xpertId))
        setupSelection(actor, input, preview, target.source, target.form, rows, visible, linked, add)
        if ((project?.xperts.length ?? 0) + additions.length > 256) preview.issues.push({ code: 'SELECTION_INVALID' })
        if (!preview.issues.length && (!('requestId' in input) || input.name)) {
            const members = Array.from(visible.values(), (x) => [x.id, x.publishAt, x.updatedAt, x.version])
            preview.previewDigest = pipelineDigest(
                JSON.parse(
                    JSON.stringify({
                        actor,
                        scope,
                        access: access?.role,
                        scopeKey: type.scopeKey,
                        project: project && [project.updatedAt, project.xperts.map((x) => x.id).sort()],
                        install: [install.id, install.updatedAt],
                        directory,
                        intent: 'requestId' in input ? [input.requestId, input.name] : undefined,
                        details:
                            'requestId' in input &&
                            (input.description !== undefined || input.managementMode !== undefined)
                                ? { description: input.description, managementMode: input.managementMode }
                                : undefined,
                        root: root.id,
                        choice,
                        target,
                        members,
                        preview
                    })
                )
            )
        }
        projectSetupPreviewSchema.parse(preview)
        return result(install.id)
    }
}
