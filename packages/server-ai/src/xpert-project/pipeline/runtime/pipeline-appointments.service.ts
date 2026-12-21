// The app is derived from the registered template and the persisted project's installation.
// Never replace a revoked appointment with the current appointment of the same Assistant.
import type { ProjectPluginRead } from '../../../agent-plugin/catalog/project-plugin-read'
import { Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import {
    agentPipelineTemplateReferenceSchema,
    isProjectPipelineApplicable,
    projectPipelineConfigurationSchema,
    type ProjectPipelineBinding,
    type ProjectPipelineConfiguration
} from '@xpert-ai/contracts'
import { ProjectPipelineContributionRegistry, type ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { normalizePluginName } from '@xpert-ai/server-core'
import { ListAssistantAppointmentsQuery, type EffectiveAppointment } from '../../../assistant-appointment/queries/index'
import { Repository } from 'typeorm'
import { ListAgentProjectAppsQuery, type InstalledProjectApp } from '../../../agent-plugin/projects/queries/index'
import {
    ListAgentPipelineTemplatesQuery,
    type InstalledPipelineTemplate
} from '../../../agent-plugin/pipeline-templates/queries/index'
import { XpertProject } from '../../entities/project.entity'
import { XpertProjectTypeService } from '../../services/project-type.service'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineDefinitionEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineRunEntity,
    type ProjectPipelineOperationEntity
} from '../persistence/pipeline.entity'
import { pipelineDigest } from '../persistence/pipeline-identity'
import { pipelineProjectionConflict } from '../projection/pipeline-projection.errors'

// Owned by a single list() invocation. Configuration, retry and execution never pass this object.
export type AppointmentCatalogRead = {
    readonly context: ProjectPipelineContext
    readonly plugins: ProjectPluginRead
    project?: XpertProject | null
    type?: Awaited<ReturnType<XpertProjectTypeService['resolve']>>
    appointments?: EffectiveAppointment[]
}

type Configuration = Pick<ProjectPipelineConfiguration, 'template' | 'binding'>
type Executor = NonNullable<ProjectPipelineBinding['executorBindings']>[string]
const denied = () => pipelineProjectionConflict('ASSISTANT_APPOINTMENT_UNAVAILABLE')

function slots(binding: ProjectPipelineBinding) {
    return Object.entries(binding.executorBindings ?? {}).filter(
        (entry): entry is [string, Extract<Executor, { kind?: 'assistant' }>] => entry[1].kind === 'assistant'
    )
}

@Injectable()
export class ProjectPipelineAppointmentsService {
    constructor(
        @InjectRepository(XpertProject) private readonly projects: Repository<XpertProject>,
        private readonly types: XpertProjectTypeService,
        private readonly contributions: ProjectPipelineContributionRegistry,
        private readonly queries: QueryBus
    ) {}

    private async owns(
        context: ProjectPipelineContext,
        config: Configuration,
        pluginName: string,
        scopeKey?: string,
        plugins?: ProjectPluginRead
    ) {
        const { template, binding } = config
        const matches = (source: Configuration) =>
            pipelineDigest(source.template) === pipelineDigest(template) &&
            slots(binding).every(([key, executor]) => {
                const original = source.binding.executorBindings?.[key]
                return original?.kind === 'assistant' && original.roleKey === executor.roleKey
            })
        if (binding.parameters.pipelineTemplate !== undefined) {
            const ref = agentPipelineTemplateReferenceSchema.parse(binding.parameters.pipelineTemplate)
            const items = await this.queries.execute<ListAgentPipelineTemplatesQuery, InstalledPipelineTemplate[]>(
                new ListAgentPipelineTemplatesQuery(ref, false, plugins)
            )
            return items.some(
                (item) =>
                    'agent-plugin/' + item.packageName === pluginName &&
                    pipelineDigest(item.reference) === pipelineDigest(ref) &&
                    matches(item.template.configuration)
            )
        }
        if (binding.parameters.agentProjectApp !== undefined) {
            const apps = await this.queries.execute<ListAgentProjectAppsQuery, InstalledProjectApp[]>(
                new ListAgentProjectAppsQuery(false, plugins)
            )
            return apps.some(
                (item) =>
                    'agent-plugin/' + item.packageName === pluginName &&
                    pipelineDigest(item.reference) === pipelineDigest(binding.parameters.agentProjectApp) &&
                    matches(item.app.configuration)
            )
        }
        return this.contributions.listForActor(context.actor).some((contribution) => {
            const source = this.contributions.getSource(contribution)
            return (
                source.kind === 'plugin' &&
                normalizePluginName(source.pluginName) === pluginName &&
                source.scopeKey === scopeKey &&
                contribution.configurations.some(matches)
            )
        })
    }

    async eligible(
        context: ProjectPipelineContext,
        config: Configuration,
        read?: AppointmentCatalogRead
    ): Promise<EffectiveAppointment[]> {
        if (read && read.context !== context) throw denied()
        const roles = new Set(slots(config.binding).map(([, executor]) => executor.roleKey))
        const { tenantId, organizationId } = context.actor
        if (!roles.size || !organizationId) return []
        const project =
            read?.project !== undefined
                ? read.project
                : await this.projects.findOne({
                      select: { applicationKey: true, projectTypeKey: true, applicationInstallationId: true },
                      where: { tenantId, organizationId, id: context.projectId }
                  })
        if (read) read.project = project
        if (
            !project?.applicationKey ||
            !project.projectTypeKey ||
            !project.applicationInstallationId ||
            !isProjectPipelineApplicable(config.template, project)
        )
            return []
        const type =
            read?.type ??
            (await this.types.resolve(
                {
                    applicationKey: project.applicationKey,
                    projectTypeKey: project.projectTypeKey
                },
                read?.plugins
            ))
        if (read) read.type = type
        const { pluginName, appName, scopeKey } = type
        if (!pluginName || !appName || !(await this.owns(context, config, pluginName, scopeKey, read?.plugins)))
            return []
        const scope = { tenantId, organizationId, pluginName, appName }
        const appointments = read?.appointments ?? (await this.loadAppointments(scope))
        if (read) read.appointments = appointments
        return appointments.filter(
            (item) => item.installationId === project.applicationInstallationId && roles.has(item.roleKey)
        )
    }

    private loadAppointments(scope: { tenantId: string; organizationId: string; pluginName: string; appName: string }) {
        return this.queries.execute<ListAssistantAppointmentsQuery, EffectiveAppointment[]>(
            new ListAssistantAppointmentsQuery(scope)
        )
    }

    /** The caller has verified the installation and template provenance. */
    async forInstallation(
        scope: { tenantId: string; organizationId: string; pluginName: string; appName: string },
        installationId: string,
        roles: ReadonlySet<string>
    ) {
        const current = await this.loadAppointments(scope)
        return current.filter((item) => item.installationId === installationId && roles.has(item.roleKey))
    }

    async assertCurrent(context: ProjectPipelineContext, config: Configuration, slot?: string) {
        const selected = slots(config.binding).filter(([key]) => slot === undefined || key === slot)
        if (!selected.length) {
            if (slot !== undefined) throw denied()
            return
        }
        const rows = await this.eligible(context, config)
        for (const [, executor] of selected) {
            if (
                !executor.selectionKey ||
                !executor.appointmentId ||
                !rows.some(
                    (row) =>
                        row.appointmentId === executor.appointmentId &&
                        row.xpertId === executor.selectionKey &&
                        row.roleKey === executor.roleKey
                )
            )
                throw denied()
        }
    }

    async assertOperation(
        context: ProjectPipelineContext,
        operation: Pick<ProjectPipelineOperationEntity, 'runId' | 'nodeInstanceId' | 'roundId'>,
        xpertId?: string,
        allowOtherExecutors = false
    ) {
        const scope = projectionScope(context)
        const manager = this.projects.manager
        const run = await manager.findOneByOrFail(ProjectPipelineRunEntity, { ...scope, id: operation.runId })
        const definition = await manager.findOneByOrFail(ProjectPipelineDefinitionEntity, {
            ...scope,
            id: run.definitionId
        })
        const node = await manager.findOneByOrFail(ProjectPipelineNodeEntity, {
            ...scope,
            id: operation.nodeInstanceId,
            roundId: operation.roundId
        })
        const result = projectPipelineConfigurationSchema.safeParse({
            schemaVersion: 1,
            template: definition.definition,
            binding: run.bindingSnapshot
        })
        if (!result.success) throw denied()
        const config = result.data
        const spec =
            config.template.executionAuthority === 'platform' &&
            config.template.nodes.find((item) => item.key === node.nodeKey)
        if (allowOtherExecutors && spec && spec.kind !== 'work') return
        if (!spec || spec.kind !== 'work') throw denied()
        const executor = config.binding.executorBindings?.[spec.executorSlot]
        if (allowOtherExecutors && executor && executor.kind !== 'assistant') return
        if (executor?.kind !== 'assistant' || (xpertId && executor.selectionKey !== xpertId)) throw denied()
        await this.assertCurrent(context, config, spec.executorSlot)
    }
}
