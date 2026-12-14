import { scopedConnectionCondition } from '../copilot-provider/access/connection-query-scope'
import { ConnectionReferencesService } from './connection-references.service'
import { ConnectionDeletionService } from './connection-deletion/connection-deletion.service'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { LegacyProviderRole, AIPermissionsEnum, IAiProviderEntity, ICopilot } from '@xpert-ai/contracts'
import { DeepPartial } from '@xpert-ai/server-common'
import { ConfigService } from '@xpert-ai/server-config'
import { FindOptionsWhere, PaginationParams, TenantOrganizationAwareCrudService, User } from '@xpert-ai/server-core'
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { assign, compact, pick, uniq } from 'lodash'
import { FindManyOptions, IsNull, Repository } from 'typeorm'
import { ListModelProvidersQuery } from '../ai-model'
import { GetCopilotOrgUsageQuery } from '../copilot-organization/queries'
import { CopilotProviderService } from '../copilot-provider/copilot-provider.service'
import { MembershipService } from '../membership'
import { ModelAccessService } from '../model-access'
import { Copilot } from './copilot.entity'
import { CopilotDto } from './dto'
import { usesOrganizationCredentials } from './utils'
import { canAccessProvider, providerActorId, providerVisibilityOnCreate, visibleProviderScope } from './provider-access'

@Injectable()
export class CopilotService extends TenantOrganizationAwareCrudService<Copilot> {
    override paginate(filter?: FindManyOptions<Copilot>) {
        return this.findAll(filter)
    }

    override countBy(where?: FindOptionsWhere<Copilot>) {
        return this.count({ where })
    }

    protected override findConditionsWithTenantByUser(user: User) {
        return { ...super.findConditionsWithTenantByUser(user), visibility: visibleProviderScope() }
    }

    protected override findConditionsWithTenant(
        user: User,
        where?: FindOptionsWhere<Copilot> | FindOptionsWhere<Copilot>[]
    ) {
        const scoped = super.findConditionsWithTenant(user, where)
        return (Array.isArray(scoped) ? scoped : [scoped]).map(scopedConnectionCondition)
    }

    override async create(entity: DeepPartial<Copilot>) {
        // Legacy default roles belong to their scope and cannot refer to a private provider.
        if (entity.role && entity.visibility === 'private')
            throw new ForbiddenException(t('server-ai:Error.ProviderAccessDenied'))
        const requested =
            entity.visibility ?? (entity.role && RequestContext.getOrganizationId() ? 'organization' : undefined)
        return super.create({
            ...entity,
            visibility: providerVisibilityOnCreate(requested),
            createdById: RequestContext.currentUserId(),
            createdBy: undefined
        })
    }
    @Inject(ConnectionDeletionService)
    private readonly deletion: ConnectionDeletionService

    deletionImpact(id: string) {
        return this.deletion.inspect(id)
    }

    async delete(id: string) {
        return this.deletion.delete(id)
    }

    async softRemove(): Promise<never> {
        return this.deletion.rejectRestore()
    }
    async softDelete(): Promise<never> {
        return this.deletion.rejectRestore()
    }
    async softRecover(): Promise<never> {
        return this.deletion.rejectRestore()
    }
    async restoreSoftDelete(): Promise<never> {
        return this.deletion.rejectRestore()
    }

    async connectionReferences(id: string) {
        await this.findOne(id)
        return this.references.inspect(id)
    }

    @Inject(ConfigService)
    private readonly configService: ConfigService

    get baseUrl() {
        return this.configService.get('baseUrl') as string
    }

    constructor(
        @InjectRepository(Copilot)
        repository: Repository<Copilot>,

        private readonly queryBus: QueryBus,
        private readonly copilotProviderService: CopilotProviderService,
        private readonly membershipService: MembershipService,
        private readonly modelAccessService: ModelAccessService,
        private readonly references: ConnectionReferencesService
    ) {
        super(repository)
    }

    /**
     * Get all available copilots in organization or tenant (if not enabled anyone in organization).
     * Fill the quota of tenant copilots for organization user
     *
     * @param filter
     */
    async findAvailables(filter?: PaginationParams<Copilot>) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const copilots = await this.findAllAvailablesCopilots()
        // Filter the tenant enabled copilots for organization user
        // copilots = copilots.filter((copilot) => (organizationId && !copilot.organizationId) ? copilot.enabled : true)
        for await (const copilot of copilots) {
            if (!copilot.organizationId) {
                const usage = await this.queryBus.execute(
                    new GetCopilotOrgUsageQuery(tenantId, organizationId, copilot.id)
                )
                copilot.usage = usage ?? {
                    tokenLimit: copilot.tokenBalance,
                    tokenUsed: 0
                }
            }
        }

        return copilots
    }

    /**
     * Find all copilots in organization or tenant globally
     *
     * @param tenantId
     * @param organizationId
     * @returns All copilots
     */
    async findAllAvailablesCopilots(
        tenantId?: string | null,
        organizationId?: string | null,
        where?: FindOptionsWhere<Copilot>,
        relations?: string[]
    ) {
        tenantId = tenantId ?? RequestContext.currentTenantId()
        organizationId = organizationId ?? RequestContext.getOrganizationId()
        if (!tenantId) {
            return []
        }
        const [tenantMembershipEnabled, organizationMembershipEnabled, organizationModelsConfigured] =
            await Promise.all([
                this.membershipService.isMembershipPlanEnabled({ tenantId, organizationId: null }),
                organizationId
                    ? this.membershipService.isMembershipPlanEnabled({ tenantId, organizationId })
                    : Promise.resolve(false),
                organizationId
                    ? this.modelAccessService.hasConfiguredOrganizationModels(tenantId, organizationId)
                    : Promise.resolve(false)
            ])

        const membershipEnabled = organizationId
            ? organizationModelsConfigured
                ? organizationMembershipEnabled
                : organizationMembershipEnabled || tenantMembershipEnabled
            : tenantMembershipEnabled
        const access = membershipEnabled
            ? await this.membershipService.findModelAccess({
                  tenantId,
                  organizationId
              })
            : null
        const membershipAllowedScopes = new Set<string | null>()
        if (!organizationId) {
            if (!tenantMembershipEnabled || access?.organizationId === null) {
                membershipAllowedScopes.add(null)
            }
        } else if (organizationModelsConfigured) {
            if (!organizationMembershipEnabled || access?.organizationId === organizationId) {
                membershipAllowedScopes.add(organizationId)
            }
        } else if (organizationMembershipEnabled) {
            if (access?.organizationId === organizationId) {
                membershipAllowedScopes.add(access.membership.plan.catalogSourcePlanId ? null : organizationId)
            } else if (tenantMembershipEnabled && access?.organizationId === null) {
                membershipAllowedScopes.add(null)
            }
        } else {
            membershipAllowedScopes.add(organizationId)
            if (tenantMembershipEnabled && access?.organizationId === null) {
                membershipAllowedScopes.add(null)
            }
        }
        const allowDirectOrganizationCredentials =
            !!organizationId && !RequestContext.hasPermission(AIPermissionsEnum.MEMBERSHIP_EDIT, false)
        const queryScopes = new Set(membershipAllowedScopes)
        if (allowDirectOrganizationCredentials) {
            queryScopes.add(organizationId)
        }
        // A user's own credentials remain available even when the organization only offers a membership plan.
        const ownerId =
            organizationId && organizationId === RequestContext.getOrganizationId() ? providerActorId() : null
        const onlyOwned = ownerId && !queryScopes.has(organizationId)
        if (onlyOwned) queryScopes.add(organizationId)
        if (!queryScopes.size) return []

        const resolvedRelations = this.mergeCopilotRelations(relations)
        const baseWhere = {
            ...(where ?? {}),
            tenantId,
            enabled: true,
            visibility: visibleProviderScope(organizationId)
        }
        const scopeWhere = Array.from(queryScopes).map((scopeOrganizationId) => ({
            ...baseWhere,
            ...(onlyOwned && scopeOrganizationId === organizationId
                ? { visibility: 'private' as const, createdById: ownerId }
                : {}),
            organizationId: scopeOrganizationId ? scopeOrganizationId : IsNull()
        }))
        const items = await this.repository.find({
            where: organizationId ? scopeWhere : scopeWhere[0],
            relations: resolvedRelations
        })
        const scopedItems = items.filter(
            (copilot) => queryScopes.has(copilot.organizationId ?? null) && canAccessProvider(copilot)
        )
        const hydratedItems = await this.hydrateVisibleModelProviders(scopedItems, tenantId, organizationId ?? null)
        const availability = await Promise.all(
            hydratedItems.map(async (copilot) => {
                const scopeOrganizationId = copilot.organizationId ?? null
                if (copilot.visibility === 'private' || membershipAllowedScopes.has(scopeOrganizationId)) {
                    return true
                }
                if (!allowDirectOrganizationCredentials) {
                    return false
                }
                if (usesOrganizationCredentials(copilot, organizationId)) {
                    return true
                }
                const model = copilot.copilotModel
                if (!model?.model || !model.modelType) {
                    return false
                }
                return this.modelAccessService.hasOrganizationModelCredentials({
                    tenantId,
                    organizationId,
                    copilotId: copilot.id,
                    copilotModelId: model.model,
                    modelType: model.modelType
                })
            })
        )
        return hydratedItems.filter((_, index) => availability[index])
    }

    async findAllEnabledCopilotsWithoutMembership(
        tenantId: string,
        organizationId?: string | null,
        where?: FindOptionsWhere<Copilot>,
        relations?: string[]
    ) {
        const resolvedRelations = this.mergeCopilotRelations(relations)
        const baseWhere = {
            ...(where ?? {}),
            tenantId,
            enabled: true,
            visibility: visibleProviderScope(organizationId)
        }
        const items = await this.repository.find({
            where: organizationId
                ? [
                      { ...baseWhere, organizationId },
                      { ...baseWhere, organizationId: IsNull() }
                  ]
                : { ...baseWhere, organizationId: IsNull() },
            relations: resolvedRelations
        })

        return this.hydrateVisibleModelProviders(items.filter(canAccessProvider), tenantId, organizationId ?? null)
    }

    private mergeCopilotRelations(relations?: string[]) {
        return ['modelProvider', ...(relations ?? []).filter((relation) => relation !== 'modelProvider')]
    }

    /**
     * Insert or update by id
     *
     * @param entity
     * @returns
     */
    async upsert(entity: DeepPartial<Copilot>) {
        if (entity.id) {
            await this.update(entity.id, entity)
            return await this.findOne(entity.id)
        } else {
            return await this.create(entity)
        }
    }

    async enableRole(role: LegacyProviderRole) {
        const result = await this.findOneOrFailByWhereOptions({ role })
        const copilot = result.success
            ? await this.update(result.record.id, { enabled: true })
            : await this.create({ role, enabled: true })

        if (role === 'primary') {
            await this.initializeOrganizationMembership()
        }

        return copilot
    }

    private async initializeOrganizationMembership() {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        if (
            !tenantId ||
            !organizationId ||
            !RequestContext.isOrganizationScope() ||
            !RequestContext.hasPermission(AIPermissionsEnum.MEMBERSHIP_EDIT, false)
        ) {
            return
        }
        if (!(await this.membershipService.isMembershipPlanEnabled({ tenantId, organizationId }))) {
            return
        }

        await this.membershipService.ensureScopeInitialized({
            tenantId,
            organizationId,
            assignedById: RequestContext.currentUserId()
        })
    }

    async update(id: string, entity: DeepPartial<ICopilot>) {
        const copilot = await this.findOne(id)
        if (
            copilot.visibility === 'private' &&
            (entity.role !== undefined ||
                entity.copilotModel !== undefined ||
                ('copilotModelId' in entity && entity.copilotModelId !== undefined))
        )
            throw new ForbiddenException(t('server-ai:Error.ProviderAccessDenied'))
        if (entity.enabled === false && copilot.enabled && (await this.references.countDefaults(id)))
            throw new BadRequestException(t('server-ai:Error.ModelDefaultInUse'))
        const wasEnabled = copilot.enabled
        const saved = await this.repository.manager.transaction(async (manager) => {
            const current = await manager.findOne(Copilot, {
                where: { id, tenantId: copilot.tenantId, organizationId: copilot.organizationId ?? IsNull() },
                loadEagerRelations: false,
                lock: { mode: 'pessimistic_write' }
            })
            if (!current) throw new NotFoundException(t('server-ai:Error.ConnectionNotFound'))
            // Preserve identity and deletion state; serialize re-enabling with permanent removal.
            return manager.save(
                Copilot,
                assign(
                    current,
                    pick(
                        entity,
                        'name',
                        'role',
                        'enabled',
                        'showTokenizer',
                        'tokenBalance',
                        'options',
                        'copilotModel',
                        'copilotModelId'
                    ),
                    { updatedById: RequestContext.currentUserId() }
                )
            )
        })
        if (entity.enabled !== undefined && saved.enabled !== wasEnabled) {
            await this.modelAccessService.handleCopilotStateChanged(saved)
        }
        return saved
    }

    /**
     * Find all copilots
     */
    async findAllCopilots(params: FindManyOptions<Copilot>) {
        const result = await this.findAll(params)
        const items = await this.hydrateVisibleModelProviders(result.items)

        const providers = await this.queryBus.execute<ListModelProvidersQuery, IAiProviderEntity[]>(
            new ListModelProvidersQuery(compact(uniq(items.map((item) => item.modelProvider?.providerName))))
        )

        return {
            ...result,
            items: items.map(
                (item) =>
                    new CopilotDto(
                        {
                            ...item,
                            modelProvider: item.modelProvider
                                ? {
                                      ...item.modelProvider,
                                      provider: providers.find((_) => _.provider === item.modelProvider.providerName)
                                  }
                                : null
                        },
                        this.baseUrl
                    )
            )
        }
    }

    private async hydrateVisibleModelProviders(
        copilots: Copilot[],
        tenantId = RequestContext.currentTenantId(),
        organizationId = RequestContext.getOrganizationId()
    ) {
        if (!copilots?.length || !tenantId) {
            return copilots
        }

        const providerByCopilotId = await this.copilotProviderService.findVisibleByCopilotIds(
            copilots.map((copilot) => copilot.id),
            { tenantId, organizationId }
        )

        return copilots.map((copilot) => ({
            ...copilot,
            modelProvider: providerByCopilotId.get(copilot.id) ?? null
        }))
    }
}
