import type { BilledModelAccess } from '../../membership/membership.types'
import { Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { ResolveAssistantModelCommand } from '../../xpert/assistant-principal/resolve-assistant-model.command'
import { InjectRepository } from '@nestjs/typeorm'
import {
    AIPermissionsEnum,
    IModelAccessCatalog,
    IModelAccessCatalogItem,
    IModelAccessResolution,
    IUser,
    ModelAccessChannelEnum,
    ModelAccessOwnershipScopeEnum,
    ModelAccessRequestStatusEnum,
    ModelAccessSourceEnum,
    ModelAccessUnavailableReasonEnum,
    UserModelGrantStatusEnum,
    UserType
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { User, ResolveUserOrganizationAccessCommand } from '@xpert-ai/server-core'
import { Repository } from 'typeorm'
import { ExceedingLimitException } from '../../core/errors'
import { MembershipModelAccess, MembershipService } from '../../membership/membership.service'
import { resolveCatalogBillingPayer } from '../policy/model-access-payer'
import { ModelAccessRequest } from '../model-access-request.entity'
import {
    CatalogModelAccessBatchInput,
    CatalogModelLabel,
    MembershipFeatureState,
    ModelAccessResolutionContext,
    ModelTarget,
    ModelTargetAccessMode,
    ResolveModelInput
} from '../model-access.types'
import { UserModelGrant } from '../user-model-grant.entity'

import { ModelAccessLifecycleService } from '../lifecycle/model-access-lifecycle.service'
import { ModelAccessPolicyService } from '../policy/model-access-policy.service'
import { ModelAccessRecordsService } from '../requests/model-access-records.service'
import { ModelAccessTargetsService } from './model-access-targets.service'
import {
    canManageTargetScope,
    modelKey,
    requireTenant,
    requireUser,
    sameModelTarget,
    translate,
    userHasPermission
} from '../model-access.utils'
import { resolveTargetAccessMode } from './model-target.utils'
import { providerActorId } from '../../copilot/provider-access'

@Injectable()
export class ModelAccessCatalogService {
    constructor(
        private readonly membershipService: MembershipService,
        @InjectRepository(User)
        private readonly userRepository: Repository<User>,
        private readonly policy: ModelAccessPolicyService,
        private readonly lifecycle: ModelAccessLifecycleService,
        private readonly targets: ModelAccessTargetsService,
        private readonly records: ModelAccessRecordsService,
        private readonly commands: CommandBus
    ) {}

    private async catalogReader() {
        const tenantId = requireTenant()
        const userId = requireUser()
        const organizationId = RequestContext.getOrganizationId()
        const user = await this.policy.requireNormalUser(tenantId, userId, false)
        return { tenantId, userId, organizationId, user }
    }

    async getCatalog(): Promise<IModelAccessCatalog> {
        return this.buildCatalog(await this.catalogReader())
    }

    async getPlanCatalog() {
        const reader = await this.catalogReader()
        const { tenantId, userId, organizationId } = reader
        const access = await this.membershipService.findModelAccess({ tenantId, organizationId, userId })
        // A platform plan may also be inherited by an organization. An empty model allowlist means all models.
        if (!access || !this.policy.planCoversScope(access, null)) return { items: [] }
        if (organizationId && (await this.targets.hasConfiguredOrganizationModels(tenantId, organizationId))) {
            return { items: [] }
        }

        const catalog = await this.buildCatalog(reader, access)
        const items = catalog.items
            .filter((item) => item.ownershipScope === ModelAccessOwnershipScopeEnum.Tenant && item.planIncluded)
            .map((item) => ({
                channel: item.channel,
                ownershipScope: item.ownershipScope,
                planIncluded: item.planIncluded,
                copilotId: item.copilotId,
                copilotName: item.copilotName,
                provider: item.provider,
                providerLabel: item.providerLabel,
                model: item.model,
                modelType: item.modelType,
                modelLabel: item.modelLabel,
                allowed: item.allowed,
                unavailableReason: item.unavailableReason
            }))
        return { items }
    }

    private async buildCatalog(
        {
            tenantId,
            userId,
            organizationId,
            user
        }: { tenantId: string; userId: string; organizationId: string | null; user: IUser },
        platformPlan?: MembershipModelAccess
    ): Promise<IModelAccessCatalog> {
        await this.lifecycle.processDueGrants({ tenantId, userId })

        const [
            visibleTargets,
            requests,
            initialGrants,
            membershipAccess,
            tenantFeatureEnabled,
            organizationFeatureEnabled,
            tenantMembershipEnabled,
            organizationMembershipEnabled,
            organizationPlanConfigured,
            organizationModelsConfigured
        ] = await Promise.all([
            this.targets.loadVisibleCatalogTargets(organizationId, !!platformPlan),
            this.records.findUserRequestsForCurrentContext(tenantId, userId, organizationId),
            this.records.findUserGrantsForCurrentContext(tenantId, userId, organizationId),
            platformPlan ?? this.membershipService.findModelAccess({ tenantId, organizationId, userId }),
            this.policy.isModelAccessFeatureEnabled({
                tenantId,
                organizationId: null
            }),
            organizationId
                ? this.policy.isModelAccessFeatureEnabled({ tenantId, organizationId })
                : Promise.resolve(false),
            this.membershipService.isMembershipPlanEnabled({ tenantId, organizationId: null }),
            organizationId
                ? this.membershipService.isMembershipPlanEnabled({ tenantId, organizationId })
                : Promise.resolve(false),
            organizationId
                ? this.membershipService.hasActiveMembershipPlan({ tenantId, organizationId })
                : Promise.resolve(false),
            organizationId && !platformPlan
                ? this.targets.hasConfiguredOrganizationModels(tenantId, organizationId)
                : Promise.resolve(false)
        ])
        let grantStateChanged = false
        for (const grant of initialGrants.filter((item) => item.status === UserModelGrantStatusEnum.Active)) {
            if (await this.lifecycle.reconcileGrantAvailability(grant)) {
                grantStateChanged = true
            }
        }
        const grants = grantStateChanged
            ? await this.records.findUserGrantsForCurrentContext(tenantId, userId, organizationId)
            : initialGrants
        const targets = [...visibleTargets]
        for (const grant of grants.filter((item) => item.status === UserModelGrantStatusEnum.Active)) {
            if (targets.some((target) => sameModelTarget(grant, target))) {
                continue
            }
            const target = await this.targets.loadTarget(
                {
                    tenantId: grant.tenantId,
                    copilotId: grant.copilotId,
                    copilotModelId: grant.copilotModelId,
                    modelType: grant.modelType
                },
                grant.organizationId ?? null
            )
            if (target) {
                targets.push(target)
            }
        }
        const pendingRequests = requests.filter((item) => item.status === ModelAccessRequestStatusEnum.Requested)
        for (const request of pendingRequests) {
            await this.lifecycle.reconcilePendingRequest(request)
        }
        const effectiveRequests = pendingRequests.length
            ? await this.records.findUserRequestsForCurrentContext(tenantId, userId, organizationId)
            : requests

        // Quota belongs to the membership, not to a model. Resolve it lazily once per request.
        let quota: Promise<ModelAccessUnavailableReasonEnum | null> | undefined
        const quotaReason = () => (quota ??= this.policy.resolveQuotaReason(membershipAccess))
        const items = await Promise.all(
            targets.map((target) =>
                this.toCatalogItem(target, user, effectiveRequests, grants, membershipAccess, {
                    quotaReason,
                    tenantFeatureEnabled,
                    organizationFeatureEnabled,
                    tenantMembershipEnabled,
                    organizationMembershipEnabled,
                    organizationPlanConfigured,
                    organizationModelsConfigured,
                    runtimeOrganizationId: organizationId
                })
            )
        )

        const canRequest = items.some((item) => item.requestable)
        return {
            items,
            canRequest,
            requestBlockedReason: canRequest
                ? null
                : user.type === UserType.COMMUNICATION
                  ? ModelAccessUnavailableReasonEnum.TechnicalUser
                  : items.some((item) => canManageTargetScope(item))
                    ? 'manager'
                    : null,
            tenantFeatureEnabled,
            organizationFeatureEnabled
        }
    }

    async resolveModelAccess(input: ResolveModelInput, forInvocation = false): Promise<IModelAccessResolution> {
        const billableUserId = await this.membershipService.resolveBillableUserId({
            tenantId: input.tenantId,
            userId: input.userId,
            xpertId: input.xpertId,
            xpertBillingPayer: resolveCatalogBillingPayer(input)
        })
        const runtimeOrganizationId = input.organizationId ?? null

        await this.lifecycle.processDueGrants({
            tenantId: input.tenantId,
            userId: billableUserId,
            copilotId: input.copilotId,
            copilotModelId: input.copilotModelId,
            modelType: input.modelType
        })
        const target = await this.targets.loadTarget(input, runtimeOrganizationId)
        if (forInvocation) await this.assertProviderUsage(input, target)
        const grant = await this.records.findActiveGrantByInput(input, billableUserId)

        return this.resolveModelAccessWithContext(input, target, grant, {
            billableUserId,
            runtimeOrganizationId,
            membershipFeatureState: () =>
                this.policy.resolveMembershipFeatureState(input.tenantId, runtimeOrganizationId),
            canManageProviderModels: () =>
                this.policy.hasUserPermission(input.tenantId, billableUserId, AIPermissionsEnum.COPILOT_EDIT),
            membershipAccess: () =>
                this.membershipService.findModelAccess({
                    tenantId: input.tenantId,
                    organizationId: runtimeOrganizationId,
                    userId: billableUserId
                }),
            technicalUser: () => this.policy.isTechnicalUser(input.tenantId, billableUserId),
            modelAccessFeatureEnabled: (organizationId) =>
                this.policy.isModelAccessFeatureEnabled({ tenantId: input.tenantId, organizationId }),
            quotaReason: (access) => this.policy.resolveQuotaReason(access)
        })
    }

    async canUseCatalogModels(input: CatalogModelAccessBatchInput): Promise<boolean[]> {
        if (!input.models.length) {
            return []
        }
        const billableUserId = await this.membershipService.resolveBillableUserId({
            tenantId: input.tenantId,
            userId: input.userId,
            xpertId: input.xpertId,
            xpertBillingPayer: resolveCatalogBillingPayer(input)
        })
        const runtimeOrganizationId = input.organizationId ?? null
        const modelTypes = new Set(input.models.map((model) => model.modelType))
        await this.lifecycle.processDueGrants({
            tenantId: input.tenantId,
            userId: billableUserId,
            ...(modelTypes.size === 1 ? { modelType: input.models[0].modelType } : {})
        })

        const resolveInputs: ResolveModelInput[] = input.models.map((model) => ({
            tenantId: input.tenantId,
            organizationId: runtimeOrganizationId,
            userId: input.userId,
            xpertId: input.xpertId,
            ...model
        }))
        const [targets, grants] = await Promise.all([
            this.targets.loadTargets(resolveInputs, runtimeOrganizationId),
            this.records.findUserGrantsForCurrentContext(input.tenantId, billableUserId, runtimeOrganizationId)
        ])
        const activeGrants = grants.filter((grant) => grant.status === UserModelGrantStatusEnum.Active)

        let membershipFeatureStatePromise: Promise<MembershipFeatureState> | null = null
        let membershipAccessPromise: Promise<MembershipModelAccess | null> | null = null
        let quotaReasonPromise: Promise<ModelAccessUnavailableReasonEnum | null> | null = null
        let userStatePromise: Promise<{ canManageProviderModels: boolean; technicalUser: boolean }> | null = null
        const featureEnabledByScope = new Map<string | null, Promise<boolean>>()
        const userState = () =>
            (userStatePromise ??= this.userRepository
                .findOne({
                    where: { tenantId: input.tenantId, id: billableUserId },
                    relations: ['role', 'role.rolePermissions']
                })
                .then((user) => ({
                    canManageProviderModels: !!user && userHasPermission(user, AIPermissionsEnum.COPILOT_EDIT) === true,
                    technicalUser: user?.type === UserType.COMMUNICATION
                })))
        const context: ModelAccessResolutionContext = {
            billableUserId,
            runtimeOrganizationId,
            membershipFeatureState: () =>
                (membershipFeatureStatePromise ??= this.policy.resolveMembershipFeatureState(
                    input.tenantId,
                    runtimeOrganizationId
                )),
            canManageProviderModels: async () => (await userState()).canManageProviderModels,
            membershipAccess: () =>
                (membershipAccessPromise ??= this.membershipService.findModelAccess({
                    tenantId: input.tenantId,
                    organizationId: runtimeOrganizationId,
                    userId: billableUserId
                })),
            technicalUser: async () => (await userState()).technicalUser,
            modelAccessFeatureEnabled: (organizationId) => {
                let enabled = featureEnabledByScope.get(organizationId)
                if (!enabled) {
                    enabled = this.policy.isModelAccessFeatureEnabled({ tenantId: input.tenantId, organizationId })
                    featureEnabledByScope.set(organizationId, enabled)
                }
                return enabled
            },
            quotaReason: (access) => (quotaReasonPromise ??= this.policy.resolveQuotaReason(access))
        }

        const availability: boolean[] = []
        for (let index = 0; index < resolveInputs.length; index++) {
            const resolveInput = resolveInputs[index]
            const target = targets[index]
            const grant = activeGrants.find(
                (item) =>
                    item.copilotId === resolveInput.copilotId &&
                    item.copilotModelId === resolveInput.copilotModelId &&
                    item.modelType === resolveInput.modelType
            )
            const resolution = await this.resolveModelAccessWithContext(resolveInput, target, grant, context)
            availability.push(resolution.allowed)
        }
        return availability
    }

    async getCatalogModelLabels(input: CatalogModelAccessBatchInput): Promise<Array<CatalogModelLabel | null>> {
        if (!input.models.length) {
            return []
        }
        const runtimeOrganizationId = input.organizationId ?? null
        const targets = await this.targets.loadTargets(
            input.models.map((model) => ({
                tenantId: input.tenantId,
                organizationId: runtimeOrganizationId,
                userId: input.userId,
                xpertId: input.xpertId,
                ...model
            })),
            runtimeOrganizationId
        )
        return targets.map((target) =>
            target
                ? {
                      capabilities: target.capabilities,
                      providerLabel: target.providerLabel,
                      provider: target.provider,
                      providerIconSmall: target.providerIconSmall,
                      providerBackground: target.providerBackground,
                      modelLabel: target.modelLabel
                  }
                : null
        )
    }

    private async resolveModelAccessWithContext(
        input: ResolveModelInput,
        target: ModelTarget | null,
        grant: UserModelGrant | null | undefined,
        context: ModelAccessResolutionContext
    ): Promise<IModelAccessResolution> {
        const fallbackScope = ModelAccessOwnershipScopeEnum.Tenant
        if (!target) {
            if (grant) {
                await this.lifecycle.revokeGrantForDeletedModel(grant)
            }
            return {
                allowed: false,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: context.billableUserId,
                copilotId: input.copilotId,
                copilotModelId: input.copilotModelId,
                modelType: input.modelType,
                accessSource: grant ? ModelAccessSourceEnum.Grant : null,
                grantId: grant?.id,
                multiplier: 1,
                scope: grant?.ownershipScope ?? fallbackScope,
                organizationId: grant?.organizationId ?? null,
                unavailableReason: ModelAccessUnavailableReasonEnum.ModelDeleted
            }
        }

        if (
            target.visibility === 'private' &&
            (target.createdById !== input.userId ||
                input.userId !== providerActorId() ||
                target.tenantId !== input.tenantId ||
                target.organizationId !== input.organizationId)
        ) {
            throw new ExceedingLimitException(
                translate('server-ai:Error.ProviderAccessDenied', 'Provider unavailable.')
            )
        }

        const membershipFeatureState = await context.membershipFeatureState()
        const canManageProviderModels =
            target.usesOrganizationCredentials &&
            membershipFeatureState.organizationEnabled &&
            membershipFeatureState.organizationPlanConfigured
                ? await context.canManageProviderModels()
                : false
        // An Assistant principal may consume its own published organization model configuration.
        // It never grants provider management or access to a human's membership/wallet.
        const assistantPrincipal =
            input.organizationId &&
            input.xpertId &&
            target.organizationId === input.organizationId &&
            target.usesOrganizationCredentials &&
            (await this.commands.execute(
                new ResolveAssistantModelCommand(
                    {
                        tenantId: input.tenantId,
                        organizationId: input.organizationId,
                        userId: input.userId
                    },
                    input.xpertId,
                    { copilotId: target.copilotId, model: target.model, modelType: target.modelType }
                )
            ))
        const accessMode = assistantPrincipal
            ? ModelTargetAccessMode.Direct
            : resolveTargetAccessMode(
                  target,
                  context.runtimeOrganizationId,
                  membershipFeatureState,
                  canManageProviderModels
              )
        if (accessMode === ModelTargetAccessMode.Direct) {
            return {
                allowed: target.enabled,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: context.billableUserId,
                copilotId: target.copilotId,
                copilotModelId: target.copilotModelId,
                provider: target.provider,
                modelType: target.modelType,
                model: target.model,
                accessSource: ModelAccessSourceEnum.Direct,
                multiplier: 1,
                scope: target.ownershipScope,
                organizationId: target.organizationId,
                unavailableReason: target.enabled ? null : ModelAccessUnavailableReasonEnum.ModelDisabled
            }
        }
        if (accessMode === ModelTargetAccessMode.Blocked) {
            if (grant) {
                await this.lifecycle.recordGrantAvailability(grant, ModelAccessUnavailableReasonEnum.FeatureDisabled)
            }
            return {
                allowed: false,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: context.billableUserId,
                copilotId: target.copilotId,
                copilotModelId: target.copilotModelId,
                provider: target.provider,
                modelType: target.modelType,
                model: target.model,
                accessSource: grant ? ModelAccessSourceEnum.Grant : null,
                grantId: grant?.id,
                multiplier: 1,
                scope: target.ownershipScope,
                organizationId: target.organizationId,
                unavailableReason: ModelAccessUnavailableReasonEnum.FeatureDisabled
            }
        }

        const membershipAccess = await context.membershipAccess()
        if (this.policy.isPlanIncluded(target, membershipAccess)) {
            const unavailableReason = target.enabled
                ? await context.quotaReason(membershipAccess)
                : ModelAccessUnavailableReasonEnum.ModelDisabled
            return {
                allowed: target.enabled,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: context.billableUserId,
                copilotId: target.copilotId,
                copilotModelId: target.copilotModelId,
                provider: target.provider,
                modelType: target.modelType,
                model: target.model,
                accessSource: ModelAccessSourceEnum.Plan,
                planId: membershipAccess?.membership.planId,
                multiplier: this.membershipService.resolveModelMultiplierForPlan(
                    membershipAccess.membership.plan,
                    target.provider,
                    target.model
                ),
                scope: target.ownershipScope,
                organizationId: target.organizationId,
                unavailableReason
            }
        }

        if (!grant) {
            return {
                allowed: false,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: context.billableUserId,
                copilotId: target.copilotId,
                copilotModelId: target.copilotModelId,
                provider: target.provider,
                modelType: target.modelType,
                model: target.model,
                accessSource: null,
                multiplier: 1,
                scope: target.ownershipScope,
                organizationId: target.organizationId,
                unavailableReason: membershipAccess ? null : ModelAccessUnavailableReasonEnum.MembershipRequired
            }
        }

        if (await context.technicalUser()) {
            await this.lifecycle.recordGrantAvailability(grant, ModelAccessUnavailableReasonEnum.TechnicalUser)
            return {
                allowed: false,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: context.billableUserId,
                copilotId: target.copilotId,
                copilotModelId: target.copilotModelId,
                provider: target.provider,
                modelType: target.modelType,
                model: target.model,
                accessSource: ModelAccessSourceEnum.Grant,
                grantId: grant.id,
                planId: membershipAccess?.membership.planId,
                multiplier: 1,
                scope: target.ownershipScope,
                organizationId: target.organizationId,
                unavailableReason: ModelAccessUnavailableReasonEnum.TechnicalUser
            }
        }

        const featureEnabled = await context.modelAccessFeatureEnabled(target.organizationId)
        const unavailableReason = !featureEnabled
            ? ModelAccessUnavailableReasonEnum.FeatureDisabled
            : !target.enabled
              ? ModelAccessUnavailableReasonEnum.ModelDisabled
              : await context.quotaReason(membershipAccess)
        await this.lifecycle.recordGrantAvailability(grant, unavailableReason)
        return {
            allowed:
                unavailableReason === null ||
                unavailableReason === ModelAccessUnavailableReasonEnum.QuotaExhausted ||
                unavailableReason === ModelAccessUnavailableReasonEnum.MembershipRequired,
            channel: ModelAccessChannelEnum.Xpert,
            billableUserId: context.billableUserId,
            copilotId: target.copilotId,
            copilotModelId: target.copilotModelId,
            provider: target.provider,
            modelType: target.modelType,
            model: target.model,
            accessSource: ModelAccessSourceEnum.Grant,
            grantId: grant.id,
            planId: membershipAccess?.membership.planId,
            multiplier: 1,
            scope: target.ownershipScope,
            organizationId: target.organizationId,
            unavailableReason
        }
    }

    private async assertProviderUsage(input: ResolveModelInput, target: ModelTarget | null) {
        if (
            target?.visibility === 'private' &&
            !(await this.commands.execute(
                new ResolveUserOrganizationAccessCommand({
                    tenantId: input.tenantId,
                    organizationId: input.organizationId,
                    userId: input.userId
                })
            ))
        ) {
            throw new ExceedingLimitException(
                translate('server-ai:Error.ProviderAccessDenied', 'Provider unavailable.')
            )
        }
    }

    async assertCanUseModel(input: ResolveModelInput): Promise<BilledModelAccess> {
        const resolution = await this.resolveModelAccess(input, true)
        if (!resolution.allowed) {
            throw new ExceedingLimitException(
                translate(
                    'server-ai:Error.CopilotModelUnavailableForMembershipPlan',
                    'Copilot model is not available for the current account.'
                )
            )
        }
        const entitlement = await this.membershipService.assertCanUse(
            {
                tenantId: input.tenantId,
                organizationId: input.organizationId,
                copilotOrganizationId: resolution.organizationId,
                copilotId: resolution.copilotId,
                userId: resolution.billableUserId,
                provider: resolution.provider ?? undefined,
                model: resolution.model ?? undefined
            },
            resolution
        )
        return entitlement
            ? { ...resolution, planId: entitlement.planId, entitlement: Object.freeze(entitlement) }
            : resolution
    }

    async canUseCatalogModel(input: ResolveModelInput): Promise<boolean> {
        const resolution = await this.resolveModelAccess(input)
        return resolution.allowed
    }

    private async toCatalogItem(
        target: ModelTarget,
        user: IUser,
        requests: ModelAccessRequest[],
        grants: UserModelGrant[],
        membershipAccess: MembershipModelAccess | null,
        features: {
            quotaReason: () => Promise<ModelAccessUnavailableReasonEnum | null>
            tenantFeatureEnabled: boolean
            organizationFeatureEnabled: boolean
            tenantMembershipEnabled: boolean
            organizationMembershipEnabled: boolean
            organizationPlanConfigured: boolean
            organizationModelsConfigured: boolean
            runtimeOrganizationId: string | null
        }
    ): Promise<IModelAccessCatalogItem> {
        const accessMode = resolveTargetAccessMode(
            target,
            features.runtimeOrganizationId,
            {
                tenantEnabled: features.tenantMembershipEnabled,
                organizationEnabled: features.organizationMembershipEnabled,
                organizationPlanConfigured: features.organizationPlanConfigured,
                organizationModelsConfigured: features.organizationModelsConfigured
            },
            userHasPermission(user, AIPermissionsEnum.COPILOT_EDIT) === true
        )
        const planIncluded =
            accessMode === ModelTargetAccessMode.Membership && this.policy.isPlanIncluded(target, membershipAccess)
        const grant =
            grants.find((item) => sameModelTarget(item, target) && item.status === UserModelGrantStatusEnum.Active) ??
            null
        const effectiveGrant = user.type === UserType.COMMUNICATION ? null : grant
        const pendingRequest =
            requests.find(
                (item) => sameModelTarget(item, target) && item.status === ModelAccessRequestStatusEnum.Requested
            ) ?? null
        const featureEnabled =
            target.ownershipScope === ModelAccessOwnershipScopeEnum.Tenant
                ? features.tenantFeatureEnabled
                : features.organizationFeatureEnabled
        const manager = canManageTargetScope(target)
        const quotaReason = accessMode === ModelTargetAccessMode.Membership ? await features.quotaReason() : null
        const grantUnavailableReason = effectiveGrant
            ? accessMode === ModelTargetAccessMode.Blocked || !featureEnabled
                ? ModelAccessUnavailableReasonEnum.FeatureDisabled
                : !target.enabled
                  ? ModelAccessUnavailableReasonEnum.ModelDisabled
                  : quotaReason
            : null
        if (grant && !effectiveGrant) {
            await this.lifecycle.recordGrantAvailability(grant, ModelAccessUnavailableReasonEnum.TechnicalUser)
        } else if (effectiveGrant) {
            await this.lifecycle.recordGrantAvailability(effectiveGrant, grantUnavailableReason)
        }
        return {
            key: modelKey(target),
            channel: ModelAccessChannelEnum.Xpert,
            copilotId: target.copilotId,
            copilotModelId: target.copilotModelId,
            copilotName: target.copilotName,
            provider: target.provider,
            providerLabel: target.providerLabel,
            modelType: target.modelType,
            model: target.model,
            modelLabel: target.modelLabel,
            ownershipScope: target.ownershipScope,
            organizationId: target.organizationId,
            accessSource:
                accessMode === ModelTargetAccessMode.Direct
                    ? ModelAccessSourceEnum.Direct
                    : planIncluded
                      ? ModelAccessSourceEnum.Plan
                      : effectiveGrant
                        ? ModelAccessSourceEnum.Grant
                        : null,
            grantId: effectiveGrant?.id,
            planIncluded,
            allowed:
                accessMode === ModelTargetAccessMode.Direct
                    ? target.enabled
                    : accessMode === ModelTargetAccessMode.Membership &&
                      ((planIncluded && target.enabled) ||
                          (!!effectiveGrant &&
                              (grantUnavailableReason === null ||
                                  grantUnavailableReason === ModelAccessUnavailableReasonEnum.QuotaExhausted ||
                                  grantUnavailableReason === ModelAccessUnavailableReasonEnum.MembershipRequired))),
            requestable:
                accessMode === ModelTargetAccessMode.Membership &&
                user.type !== UserType.COMMUNICATION &&
                target.listedForRequest === true &&
                target.enabled &&
                featureEnabled &&
                !manager &&
                !planIncluded &&
                !effectiveGrant &&
                !pendingRequest,
            unavailableReason:
                accessMode === ModelTargetAccessMode.Direct
                    ? target.enabled
                        ? null
                        : ModelAccessUnavailableReasonEnum.ModelDisabled
                    : accessMode === ModelTargetAccessMode.Blocked
                      ? ModelAccessUnavailableReasonEnum.FeatureDisabled
                      : planIncluded && !target.enabled
                        ? ModelAccessUnavailableReasonEnum.ModelDisabled
                        : planIncluded
                          ? quotaReason
                          : grantUnavailableReason,
            pendingRequest,
            grant: effectiveGrant
        }
    }
}
