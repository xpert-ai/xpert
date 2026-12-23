import { ForbiddenException } from '@nestjs/common'
import type { CapabilityScope } from './capability-binding-registry'

/** A callback's host scope is independent of any project named in its arguments. */
export function viewHostProjectId(scope: CapabilityScope) {
    const host = scope.chain[0].view?.context
    return host?.hostType === 'project' ? host.hostId : host?.runtimeScope?.projectId
}

/** Verify an explicit actor, then forward only identity fields supplied by the host. */
export function trustedViewActor(scope: CapabilityScope, actor: unknown) {
    const { tenantId, organizationId, userId } = scope.chain[0]
    if (
        !tenantId ||
        !userId ||
        !actor ||
        typeof actor !== 'object' ||
        !('tenantId' in actor) ||
        actor.tenantId !== tenantId ||
        !('userId' in actor) ||
        actor.userId !== userId ||
        ('organizationId' in actor ? (actor.organizationId ?? null) : null) !== (organizationId ?? null)
    )
        throw new ForbiddenException()
    return Object.freeze({ tenantId, organizationId, userId })
}
