import { ForbiddenException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { providerActorId } from '../copilot/provider-access'
import type { BilledModelAccess } from '../membership/membership.types'
import type { ResolveModelInput } from './model-access.types'
import type { QueryBus } from '@nestjs/cqrs'
import type { ModelAccessTargetsService } from './catalog/model-access-targets.service'
import type { MembershipService } from '../membership/membership.service'
import { AiModelTypeEnum, ModelAccessChannelEnum, ModelAccessSourceEnum } from '@xpert-ai/contracts'
import {
    type AuthorizeManagedModelQuery,
    type ManagedModelInvocation,
    ResolveManagedModelResourceQuery
} from './queries/index'

// A request field or a serialized copy cannot convey authority. Consume once when creating the model.
type Authorization = {
    tenantId: string
    organizationId: string | null
    providerId: string
    access: BilledModelAccess
}
const issued = new WeakMap<ManagedModelInvocation, Authorization>()

function issueManagedModel(invocation: ManagedModelInvocation, authorization: Authorization) {
    issued.set(Object.freeze(invocation), authorization)
    return invocation
}

export function consumeManagedModel(
    invocation: ManagedModelInvocation,
    input: ResolveModelInput,
    providerId: string
): BilledModelAccess {
    const grant = issued.get(invocation)
    issued.delete(invocation)
    if (
        !grant ||
        grant.tenantId !== input.tenantId ||
        input.tenantId !== RequestContext.currentTenantId() ||
        grant.organizationId !== (input.organizationId ?? null) ||
        grant.organizationId !== (RequestContext.getOrganizationId() ?? null) ||
        input.userId !== providerActorId() ||
        input.userId !== grant.access.billableUserId ||
        grant.providerId !== providerId ||
        input.copilotId !== grant.access.copilotId ||
        input.copilotModelId !== grant.access.copilotModelId ||
        input.modelType !== grant.access.modelType
    )
        throw new ForbiddenException()
    return grant.access
}

export async function authorizeManagedModel(
    { resourceId, context }: AuthorizeManagedModelQuery,
    queries: QueryBus,
    targets: ModelAccessTargetsService,
    membership: MembershipService
): Promise<ManagedModelInvocation> {
    if (typeof resourceId !== 'string' || !resourceId.trim()) throw new ForbiddenException()
    const { operation, originId, model, ownerOrganizationId, index } = await queries.execute(
        new ResolveManagedModelResourceQuery(resourceId, context)
    )
    const tenantId = RequestContext.currentTenantId()
    const organizationId = RequestContext.getOrganizationId() ?? null
    const userId = providerActorId()
    const connection = model.copilot
    const provider = connection?.modelProvider
    if (
        !tenantId ||
        !userId ||
        !originId ||
        originId !== resourceId ||
        !index ||
        index.modelId !== model.id ||
        operation !== 'embed_query' ||
        model.modelType !== AiModelTypeEnum.TEXT_EMBEDDING ||
        (ownerOrganizationId !== null && ownerOrganizationId !== organizationId) ||
        model.tenantId !== tenantId ||
        (model.organizationId ?? null) !== ownerOrganizationId ||
        !model.model ||
        !model.copilotId ||
        model.copilotId !== connection?.id ||
        connection.tenantId !== tenantId ||
        (connection.organizationId ?? null) !== ownerOrganizationId ||
        connection.visibility !== (ownerOrganizationId ? 'organization' : 'tenant') ||
        !provider?.id ||
        provider.copilotId !== connection.id ||
        provider.tenantId !== tenantId ||
        (provider.organizationId ?? null) !== ownerOrganizationId
    )
        throw new ForbiddenException()
    const identity = { tenantId, copilotId: connection.id, copilotModelId: model.model, modelType: model.modelType }
    const target = await targets.loadTarget(identity, organizationId, provider.id)
    if (
        !target?.enabled ||
        target.visibility !== connection.visibility ||
        target.organizationId !== ownerOrganizationId ||
        target.provider !== provider.providerName
    )
        throw new ForbiddenException()

    const entitlement = await membership.resolveConsumptionEntitlement({
        tenantId,
        userId,
        organizationId,
        ownerOrganizationId,
        provider: target.provider,
        model: target.model
    })
    return issueManagedModel(
        { operation, originId, index: Object.freeze(index) },
        {
            tenantId,
            organizationId,
            providerId: provider.id,
            access: Object.freeze({
                allowed: true,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: userId,
                copilotId: target.copilotId,
                copilotModelId: target.copilotModelId,
                modelType: target.modelType,
                model: target.model,
                provider: target.provider,
                organizationId: target.organizationId,
                scope: target.ownershipScope,
                accessSource: entitlement ? ModelAccessSourceEnum.Plan : ModelAccessSourceEnum.Direct,
                multiplier: entitlement?.multiplier ?? 1,
                planId: entitlement?.planId,
                entitlement: entitlement ? Object.freeze(entitlement) : undefined
            })
        }
    )
}
