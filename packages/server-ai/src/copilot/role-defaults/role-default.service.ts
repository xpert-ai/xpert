import { impactSql, roleImpact } from './role-impact'
import { AssistantCapabilityProviderRegistry } from '@xpert-ai/plugin-sdk'
import { ForbiddenException, Optional } from '@nestjs/common'
import { ModelFeature } from '@xpert-ai/contracts'
import { sharedProviderVisibility } from '../provider-access'
import { BadRequestException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { QueryBus } from '@nestjs/cqrs'
import { FindOptionsWhere, In, IsNull, Repository } from 'typeorm'
import { t } from 'i18next'
import {
    AiModelTypeEnum,
    DefaultModelRole,
    defaultModelDefinition,
    DEFAULT_MODEL_DEFINITIONS,
    ICopilotWithProvider,
    ModelBinding,
    modelBindingSchema,
    RoleDefaultInput,
    RoleDefaultSetting,
    transitionModelParameters
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { CopilotRoleDefault } from './role-default.entity'
import { Copilot } from '../copilot.entity'
import { CopilotModelCatalogMode, FindCopilotModelsQuery } from '../queries/copilot-model-find.query'
import { CopilotProviderModelParameterRulesQuery } from '../../copilot-provider/queries/model-parameter-rules.query'
import type { ParameterRule } from '@xpert-ai/contracts'

interface ResolvedDefault {
    configured: boolean
    disabled?: boolean
    binding: ModelBinding | null
    sourceOrganizationId: string | null
}

function assigned(row: CopilotRoleDefault, organizationId: string | null): ResolvedDefault {
    return {
        configured: true,
        ...(row.mode === 'disabled' ? { disabled: true } : {}),
        binding: row.mode === 'fixed' ? modelBindingSchema.parse(row.binding) : null,
        sourceOrganizationId: organizationId
    }
}

function legacyBinding(connection: Copilot | undefined): ModelBinding | null {
    const model = connection?.copilotModel
    if (!connection || !model?.model || !model.modelType) return null
    const parsed = modelBindingSchema.safeParse({
        copilotId: connection.id,
        model: model.model,
        modelType: model.modelType,
        options: model.options
    })
    return parsed.success ? parsed.data : null
}

@Injectable()
export class CopilotRoleDefaultService {
    constructor(
        @InjectRepository(CopilotRoleDefault) private readonly defaults: Repository<CopilotRoleDefault>,
        @InjectRepository(Copilot) private readonly connections: Repository<Copilot>,
        private readonly queries: QueryBus,
        @Optional() private readonly capabilities?: AssistantCapabilityProviderRegistry
    ) {}

    async resolve(tenantId: string, organizationId: string | null, role: DefaultModelRole): Promise<ResolvedDefault> {
        const roles = await this.resolveMany(tenantId, organizationId, [role])
        return roles.get(role)!
    }

    /** Resolve a request's roles together. Availability and authorization still belong to the caller's catalog. */
    async resolveMany(tenantId: string, organizationId: string | null, roles: readonly DefaultModelRole[]) {
        const { effective } = await this.readDefaults(tenantId, organizationId, roles, false)
        return effective
    }

    /** Load only shared fallback bindings, without fetching provider credentials or keeping state across requests. */
    private async readDefaults(
        tenantId: string,
        organizationId: string | null,
        roles: readonly DefaultModelRole[],
        includeTenantPreview: boolean
    ) {
        const effective = new Map<DefaultModelRole, ResolvedDefault>()
        const inherited = new Map<DefaultModelRole, ModelBinding | null>()
        const own = new Map<DefaultModelRole, CopilotRoleDefault>()
        const tenant = new Map<DefaultModelRole, CopilotRoleDefault>()
        const requested = [...new Set(roles)]
        if (!requested.length) return { effective, inherited, own }
        if (!tenantId) throw new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))

        const rows = await this.defaults.findBy({
            tenantId,
            scopeKey: organizationId ? In([organizationId, 'tenant']) : 'tenant',
            role: In(requested)
        })
        for (const row of rows) {
            if (row.scopeKey === 'tenant') tenant.set(row.role, row)
            if (row.scopeKey === (organizationId ?? 'tenant')) own.set(row.role, row)
        }

        const filters: FindOptionsWhere<Copilot>[] = []
        for (const role of requested) {
            const legacyRole = defaultModelDefinition(role).legacyRole
            if (!legacyRole) continue
            const filter = { tenantId, visibility: sharedProviderVisibility(), role: legacyRole, enabled: true }
            const local = own.get(role)
            if (organizationId && !local) filters.push({ ...filter, organizationId })
            if ((!local || local.mode === 'inherit' || includeTenantPreview) && !tenant.has(role))
                filters.push({ ...filter, organizationId: IsNull() })
        }
        const fallback = filters.length
            ? await this.connections.find({
                  where: filters,
                  loadEagerRelations: false,
                  relations: { copilotModel: true },
                  select: {
                      id: true,
                      organizationId: true,
                      role: true,
                      copilotModel: { model: true, modelType: true, options: true }
                  },
                  order: { createdAt: 'ASC', id: 'ASC' }
              })
            : []
        for (const role of requested) {
            const local = own.get(role)
            const legacyRole = defaultModelDefinition(role).legacyRole
            const legacy = (id: string | null) =>
                legacyRole
                    ? legacyBinding(
                          fallback.find((row) => row.role === legacyRole && (row.organizationId ?? null) === id)
                      )
                    : null
            // An organization override must remain independent of an unused tenant assignment.
            if (organizationId && local?.mode !== 'inherit') {
                if (local) {
                    effective.set(role, assigned(local, organizationId))
                } else {
                    const binding = legacy(organizationId)
                    if (binding)
                        effective.set(role, { configured: false, binding, sourceOrganizationId: organizationId })
                }
                if (effective.has(role) && !includeTenantPreview) continue
            }
            const parent = tenant.get(role)
            const tenantDefault: ResolvedDefault =
                parent && parent.mode !== 'inherit'
                    ? assigned(parent, null)
                    : { configured: false, binding: legacy(null), sourceOrganizationId: null }
            if (organizationId && includeTenantPreview) inherited.set(role, tenantDefault.binding)

            if (!effective.has(role))
                effective.set(role, local?.mode === 'inherit' ? { ...tenantDefault, configured: true } : tenantDefault)
        }
        return { effective, inherited, own }
    }

    /** Setup can edit an owned connection even before it has a usable model. Never edit inherited tenant credentials. */
    async setupConnection(role: DefaultModelRole) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId() ?? null
        const own = await this.defaults.findOneBy({ tenantId, scopeKey: organizationId ?? 'tenant', role })
        if (own?.mode === 'fixed') {
            const binding = modelBindingSchema.parse(own.binding)
            const connection = await this.connections.findOne({
                where: {
                    id: binding.copilotId,
                    tenantId,
                    visibility: sharedProviderVisibility(),
                    organizationId: organizationId ?? IsNull()
                }
            })
            return connection ? { ...connection, copilotModel: binding } : null
        }
        const legacyRole = defaultModelDefinition(role).legacyRole
        return legacyRole
            ? this.connections.findOne({
                  where: {
                      tenantId,
                      visibility: sharedProviderVisibility(),
                      organizationId: organizationId ?? IsNull(),
                      role: legacyRole
                  },
                  order: { createdAt: 'ASC', id: 'ASC' }
              })
            : null
    }

    async explicit(tenantId: string, organizationId: string | null, role: DefaultModelRole): Promise<ResolvedDefault> {
        const resolved = await this.resolve(tenantId, organizationId, role)
        return resolved.configured
            ? resolved
            : { configured: false, binding: null, sourceOrganizationId: organizationId }
    }

    async list(): Promise<RoleDefaultSetting[]> {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId() ?? null
        const { effective, inherited, own } = await this.readDefaults(
            tenantId,
            organizationId,
            DEFAULT_MODEL_DEFINITIONS.map(({ role }) => role),
            true
        )
        const catalogs = new Map<AiModelTypeEnum, ICopilotWithProvider[]>()
        const result: RoleDefaultSetting[] = []
        for (const { role } of DEFAULT_MODEL_DEFINITIONS) {
            const resolved = effective.get(role)!
            const binding = resolved.binding
            const inheritedBinding = inherited.get(role) ?? null
            for (const item of [binding, inheritedBinding]) {
                if (item && !catalogs.has(item.modelType))
                    catalogs.set(item.modelType, await this.catalog(item.modelType))
            }
            const available = (item: ModelBinding | null) =>
                !!item &&
                item.modelType === defaultModelDefinition(role).modelType &&
                !!catalogs
                    .get(item.modelType)
                    ?.some(
                        (entry) =>
                            entry.id === item.copilotId &&
                            entry.providerWithModels.models.some(
                                (model) => model.model === item.model && model.model_type === item.modelType
                            )
                    )
            const connection = binding
                ? catalogs.get(binding.modelType)?.find((entry) => entry.id === binding.copilotId)
                : null
            result.push({
                role,
                mode:
                    own.get(role)?.mode ??
                    (resolved.configured
                        ? 'inherit'
                        : defaultModelDefinition(role).legacyRole
                          ? 'legacy'
                          : organizationId
                            ? 'inherit'
                            : 'disabled'),
                binding,
                sourceOrganizationId: resolved.sourceOrganizationId,
                connectionName: connection?.name || connection?.modelProvider?.providerName,
                inheritedBinding,
                inheritedAvailable: available(inheritedBinding),
                available: available(binding)
            })
        }
        return result
    }

    private async usage() {
        const tenantId = RequestContext.currentTenantId()
        if (!tenantId) throw new ForbiddenException()
        const rows = await this.defaults.manager.query(impactSql, [
            tenantId,
            RequestContext.getOrganizationId() ?? null
        ])
        return roleImpact(rows, this.capabilities)
    }

    async impact() {
        const groups = await this.usage()
        // No names, workspace identifiers, capability selections or private preferences leave this service.
        return Object.entries(groups).map(([role, { assistants, agents }]) => ({ role, assistants, agents }))
    }

    async save(inputs: RoleDefaultInput[]) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId() ?? null
        const catalogs = new Map<AiModelTypeEnum, ICopilotWithProvider[]>()
        const roles = inputs.filter(
            (input) => input.mode !== 'disabled' && ['primary', 'secondary', 'reasoning'].includes(input.role)
        )
        const groups = roles.length ? await this.usage() : undefined
        const inherited = roles.filter((input) => input.mode === 'inherit').map((input) => input.role)
        const tenant = inherited.length ? await this.resolveMany(tenantId, null, inherited) : undefined
        for (const input of inputs) {
            if (input.mode === 'inherit' && !organizationId)
                throw new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
            if (
                input.mode !== 'disabled' &&
                (input.role === 'primary' || input.role === 'secondary' || input.role === 'reasoning')
            ) {
                const group = groups[input.role]
                if (group.assistants || group.agents) {
                    const binding = input.mode === 'fixed' ? input.binding : tenant?.get(input.role)?.binding
                    if (!catalogs.has(AiModelTypeEnum.LLM))
                        catalogs.set(AiModelTypeEnum.LLM, await this.catalog(AiModelTypeEnum.LLM))
                    const connection = catalogs.get(AiModelTypeEnum.LLM).find((c) => c.id === binding?.copilotId)
                    const model = connection?.providerWithModels?.models?.find(
                        (m) => m.model === binding?.model && m.model_type === AiModelTypeEnum.LLM
                    )
                    if (!model || connection.visibility === 'private' || connection.modelProvider?.isValid === false)
                        throw new BadRequestException(t('server-ai:Error.ModelDefaultUnavailable'))
                    for (const feature of group.required)
                        if (
                            !model.features?.includes(feature) &&
                            !(
                                feature === ModelFeature.TOOL_CALL &&
                                model.features?.includes(ModelFeature.MULTI_TOOL_CALL)
                            )
                        )
                            throw new BadRequestException(
                                t('server-ai:Error.DefaultRoleFeatureMissing', { role: input.role, feature })
                            )
                }
            }
            if (input.mode !== 'fixed') continue
            const expected = defaultModelDefinition(input.role).modelType
            if (input.binding.modelType !== expected)
                throw new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
            if (!catalogs.has(expected)) catalogs.set(expected, await this.catalog(expected))
            const connection = catalogs.get(expected)?.find((entry) => entry.id === input.binding.copilotId)
            if (
                connection?.visibility === 'private' ||
                !connection?.providerWithModels.models.some(
                    (model) => model.model === input.binding.model && model.model_type === expected
                )
            ) {
                throw new BadRequestException(t('server-ai:Error.ModelDefaultUnavailable'))
            }
            const rules = await this.queries.execute<CopilotProviderModelParameterRulesQuery, ParameterRule[]>(
                new CopilotProviderModelParameterRulesQuery(connection.modelProvider.id, expected, input.binding.model)
            )
            const transition = transitionModelParameters(input.binding.options, rules, 'compatible')
            if (transition.missing.length) throw new BadRequestException(t('server-ai:Error.ModelParametersRequired'))
            input.binding.options = transition.options
        }
        await this.defaults.manager.transaction(async (manager) => {
            for (const input of inputs) {
                await manager.getRepository(CopilotRoleDefault).upsert(
                    {
                        tenantId,
                        organizationId,
                        scopeKey: organizationId ?? 'tenant',
                        role: input.role,
                        mode: input.mode,
                        binding: input.mode === 'fixed' ? input.binding : null
                    },
                    ['tenantId', 'scopeKey', 'role']
                )
            }
        })
        return this.list()
    }

    private catalog(type: AiModelTypeEnum) {
        return this.queries.execute<FindCopilotModelsQuery, ICopilotWithProvider[]>(
            new FindCopilotModelsQuery(type, CopilotModelCatalogMode.Management)
        )
    }
}
