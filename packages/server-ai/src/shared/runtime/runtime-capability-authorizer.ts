import { ForbiddenException } from '@nestjs/common'
import { RequestContext, type RuntimeActor, type RuntimePermission } from '@xpert-ai/plugin-sdk'
import { capabilityMethodsOf, type CapabilityMethodDeclaration } from '@xpert-ai/server-core'

type Subject = Readonly<RuntimeActor & { pluginName: string; scopeKey: string }>

/** Bind the registered plugin's method grant once. User permissions belong to the live request. */
export class RuntimeCapabilityAuthorizer {
    private constructor(
        private readonly subject: Subject,
        private readonly allowed: ReadonlyMap<string, CapabilityMethodDeclaration>
    ) {}

    static forProvider(
        subject: Subject,
        provider: object,
        capability: string,
        grants: readonly RuntimePermission[] | undefined
    ) {
        const methods = capabilityMethodsOf(provider, capability)
        if (!methods || !subject.pluginName || !subject.scopeKey) return undefined

        // Omission preserves the host's existing exposure. An explicit list is closed, even when empty.
        if (grants !== undefined) {
            const grant = grants.find((entry) => entry.capability === capability)
            for (const name of methods.keys()) if (!grant?.operations.includes(name)) methods.delete(name)
        }
        return new RuntimeCapabilityAuthorizer(subject, methods)
    }

    methods() {
        return this.allowed.entries()
    }

    assertAllowed(name: string) {
        const method = this.allowed.get(name)
        if (!method) throw new ForbiddenException()
        if (!method.permissions) return

        const { tenantId, organizationId, userId } = this.subject
        if (
            !userId ||
            !tenantId ||
            RequestContext.currentUserId() !== userId ||
            RequestContext.currentTenantId() !== tenantId ||
            (RequestContext.getOrganizationId() ?? null) !== (organizationId ?? null) ||
            !method.permissions.every((permission) => RequestContext.hasPermission(permission))
        )
            throw new ForbiddenException()
    }
}
