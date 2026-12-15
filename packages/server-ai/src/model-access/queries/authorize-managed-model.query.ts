import { Query } from '@nestjs/cqrs'
import type { ICopilotModel } from '@xpert-ai/contracts'

export type ManagedModelInvocation = Readonly<{
    operation: 'embed_query'
    originId: string
    index: Readonly<{ dimensions: number; fingerprint: string; modelId: string; collectionName: string }>
}>

export type ManagedModelResource = ManagedModelInvocation & {
    model: ICopilotModel
    ownerOrganizationId: string | null
}

/** The owner resolves access and supplies the persisted binding. Callers can only name the resource. */
export class ResolveManagedModelResourceQuery extends Query<ManagedModelResource> {
    constructor(
        readonly resourceId: string,
        readonly context: { xpertId?: string; threadId?: string }
    ) {
        super()
    }
}

export class AuthorizeManagedModelQuery extends Query<ManagedModelInvocation> {
    constructor(
        readonly resourceId: string,
        readonly context: { xpertId?: string; threadId?: string } = {}
    ) {
        super()
    }
}
