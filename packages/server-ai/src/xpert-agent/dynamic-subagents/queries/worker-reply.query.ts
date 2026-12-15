type Owner = {
    userId: string
    tenantId: string
    organizationId: string
    conversationId: string
    threadId: string
    agentKey: string
    xpertId: string
}
/** Resolve a result for an authenticated continuation. User text cannot select a worker. */
export class WorkerReplyQuery {
    constructor(
        readonly executionId: string,
        readonly owner: Owner,
        readonly revision: string
    ) {}
}
