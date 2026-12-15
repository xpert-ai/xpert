import { Query } from '@nestjs/cqrs'

/**
 * Check current connections for a successful installation in the caller's scope.
 * A missing or unrelated installation returns null and cannot authorize publication.
 */
export class GetInstalledAssistantStatusQuery extends Query<{ pendingAuthorizations: number } | null> {
    constructor(
        readonly assistantId: string,
        readonly keyPrefix: string
    ) {
        super()
    }
}
