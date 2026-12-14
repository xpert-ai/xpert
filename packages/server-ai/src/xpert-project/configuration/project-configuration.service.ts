// Configuration lives separately from Project so ordinary Project saves cannot overwrite it.
// Resolve authorization/schema/policy before locking; writes use short transactions and revision CAS.
import { projectViewRead } from '../services/project-view-read-access'
import { configuration } from '../views/project-views'
import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Repository } from 'typeorm'
import { isDeepStrictEqual } from 'node:util'
import { t } from 'i18next'
import {
    GENERAL_PROJECT_TYPE,
    type ProjectConfigurationUpdate,
    type ProjectConfigurationFormInput,
    type ProjectConfigurationForm,
    type XpertProjectConfigurationView,
    type ProjectTaskDurationConfiguration,
    type XpertProjectTypeRef
} from '@xpert-ai/contracts'
import { RequestContext, ProjectConfigurationProviderRegistry, type ProjectAccessActor } from '@xpert-ai/plugin-sdk'
import { normalizePluginName } from '@xpert-ai/server-core'
import { ModelExecutionPolicyService } from '../../model-execution/execution-policy'
import { resolveExecutionDuration } from '../../model-execution/execution-duration'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectAccessService } from '../services/project-access.service'
import { ProjectAccessRuntimeService } from '../services/project-access-runtime.service'
import { XpertProjectTypeService } from '../services/project-type.service'
import { XpertProjectConfiguration } from './project-configuration.entity'
import { configurationInvalid, effectiveProjectConfiguration } from './project-configuration.schema'

@Injectable()
export class ProjectConfigurationService {
    constructor(
        @InjectRepository(XpertProjectConfiguration)
        private readonly configurations: Repository<XpertProjectConfiguration>,
        private readonly access: XpertProjectAccessService,
        private readonly runtimeAccess: ProjectAccessRuntimeService,
        private readonly types: XpertProjectTypeService,
        private readonly policies: ModelExecutionPolicyService,
        private readonly providers: ProjectConfigurationProviderRegistry
    ) {}

    private ref(project: { applicationKey?: string | null; projectTypeKey?: string | null }): XpertProjectTypeRef {
        return project.applicationKey && project.projectTypeKey
            ? { applicationKey: project.applicationKey, projectTypeKey: project.projectTypeKey }
            : GENERAL_PROJECT_TYPE
    }

    private where(projectId: string, actor: { tenantId?: string; organizationId?: string | null }) {
        if (!actor.tenantId) throw configurationInvalid()
        return { projectId, tenantId: actor.tenantId, organizationId: actor.organizationId ?? IsNull() }
    }

    private async provider(ref: XpertProjectTypeRef) {
        const type = await this.types.resolve(ref),
            key = type.configuration?.providerKey
        if (!key) return undefined
        const provider = this.providers.get(key, RequestContext.getOrganizationId())
        const source = this.providers.getSource(provider)
        if (
            source.kind !== 'plugin' ||
            normalizePluginName(source.pluginName) !== type.pluginName ||
            source.scopeKey !== type.scopeKey
        )
            throw configurationInvalid()
        return provider
    }

    async form(projectId: string, input: ProjectConfigurationFormInput): Promise<ProjectConfigurationForm> {
        const { view, project, pendingConfirmationId } = await this.read(projectId)
        const provider = view.canEdit ? await this.provider(view.projectType) : undefined
        const details = provider
            ? await provider.form(
                  {
                      projectId,
                      actor: {
                          tenantId: project.tenantId,
                          organizationId: project.organizationId,
                          userId: RequestContext.currentUserId()
                      }
                  },
                  view.effectiveValues,
                  input.values
              )
            : { formValues: input.values ?? view.effectiveValues, options: {}, requests: [] }
        return { ...view, ...details, ...(provider && pendingConfirmationId ? { pendingConfirmationId } : {}) }
    }

    async get(projectId: string): Promise<XpertProjectConfigurationView> {
        return (await this.read(projectId)).view
    }

    async sharedTaskDuration(projectId: string) {
        const scope = projectViewRead(projectId, configuration.viewKey)
        if (!scope?.organizationId) throw new ForbiddenException()
        const row = await this.configurations
            .createQueryBuilder('config')
            .select("config.values -> 'taskExecutionMaxDurationSeconds'", 'duration')
            .where({ projectId, tenantId: scope.tenantId, organizationId: scope.organizationId })
            .getRawOne<{ duration?: unknown }>()
        const policy = await this.policies.require(scope.tenantId)
        return resolveExecutionDuration(policy, typeof row?.duration === 'number' ? row.duration : undefined)
    }

    private async read(projectId: string) {
        const { project, role } = await this.access.assertCanRead(projectId)
        const projectType = this.ref(project)
        const schema = (await this.types.resolve(projectType)).configuration?.schema
        const row = await this.configurations.findOneBy(this.where(projectId, project))
        const effectiveValues = effectiveProjectConfiguration(schema, row?.values ?? {})
        const configured = effectiveValues.taskExecutionMaxDurationSeconds
        const maxDurationSeconds = typeof configured === 'number' ? configured : undefined
        const policy = await this.policies.require(project.tenantId)
        const view: XpertProjectConfigurationView = {
            projectType,
            revision: row?.revision ?? 0,
            schema,
            values: row?.values ?? {},
            effectiveValues,
            canEdit: project.status !== 'archived' && ['owner', 'manager'].includes(role),
            taskExecution: {
                configuredMaxDurationSeconds: maxDurationSeconds,
                defaultDurationSeconds: policy.defaultDurationSeconds ?? policy.limits.maxDurationSeconds,
                tenantMaxDurationSeconds: policy.limits.maxDurationSeconds,
                effectiveMaxDurationSeconds: resolveExecutionDuration(policy, maxDurationSeconds)
            }
        }
        return { view, project, pendingConfirmationId: row?.pendingConfirmationId }
    }

    async update(projectId: string, input: ProjectConfigurationUpdate) {
        const { project } = await this.access.assertCanManage(projectId)
        const actor = {
            tenantId: project.tenantId,
            organizationId: project.organizationId,
            userId: RequestContext.currentUserId()
        }
        const provider = await this.provider(this.ref(project))
        if (input.confirmationId && !provider) throw configurationInvalid()
        const scope = { projectId, actor }
        const values = provider ? await provider.validate(scope, input) : input.values
        effectiveProjectConfiguration((await this.types.resolve(this.ref(project))).configuration?.schema, values)
        const savedRevision = await this.configurations.manager.transaction(async (manager) => {
            // Serialize initial creation too, without locking another repository or calling external services.
            await manager.findOneOrFail(XpertProject, {
                where: {
                    id: projectId,
                    tenantId: project.tenantId,
                    organizationId: project.organizationId ?? IsNull()
                },
                lock: { mode: 'pessimistic_write' }
            })
            await this.runtimeAccess.assertHumanManageWithinTransaction({ actor, projectId }, manager)
            const repository = manager.getRepository(XpertProjectConfiguration)
            const where = this.where(projectId, project)
            const row = await repository.findOneBy(where)
            // A retry may resume the same confirmed values after the configuration commit succeeded.
            if (
                input.confirmationId &&
                row?.pendingConfirmationId === input.confirmationId &&
                (row.revision === input.revision || row.revision === input.revision + 1) &&
                isDeepStrictEqual(row.values, values)
            ) {
                return row.revision
            }
            if ((row?.revision ?? 0) !== input.revision)
                throw new ConflictException(t('server-ai:Error.ProjectConfigurationConflict'))
            await repository.save(
                repository.create({
                    ...(row ?? {}),
                    projectId,
                    tenantId: project.tenantId,
                    organizationId: project.organizationId,
                    values,
                    pendingConfirmationId: input.confirmationId ?? null,
                    revision: input.revision + 1
                })
            )
            return input.revision + 1
        })
        if (provider && input.confirmationId) {
            await provider.continue(scope, input.confirmationId, values)
            await this.configurations.update(
                {
                    ...this.where(projectId, actor),
                    revision: savedRevision,
                    pendingConfirmationId: input.confirmationId
                },
                { pendingConfirmationId: null }
            )
        }
        return this.get(projectId)
    }

    async taskDuration(projectId: string, actor: ProjectAccessActor): Promise<ProjectTaskDurationConfiguration> {
        const access = await this.runtimeAccess.assertEdit({ actor, projectId })
        const projectType = this.ref(access)
        const row = await this.configurations.findOneBy(this.where(projectId, actor))
        const values = effectiveProjectConfiguration(
            (await this.types.resolve(projectType)).configuration?.schema,
            row?.values ?? {}
        )
        // This configuration is pinned into a runner receipt and round-trips through JSONB.
        // An absent override must stay absent so persisted and in-memory receipts agree.
        return {
            projectType,
            configurationRevision: row?.revision ?? 0,
            ...(typeof values.taskExecutionMaxDurationSeconds === 'number'
                ? { maxDurationSeconds: values.taskExecutionMaxDurationSeconds }
                : {})
        }
    }
}
