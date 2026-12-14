import { RequestContext } from '@xpert-ai/plugin-sdk'
import { EntityManager, Like, MoreThan, LessThan, In } from 'typeorm'
import { invalidSetup } from '../mcp-setup.schema'
import { McpConsumerOAuthSession } from './mcp-consumer-oauth-session.entity'
import { McpConsumerOAuthCredential } from './mcp-consumer-oauth-credential.entity'

// The provisional UUID is server-issued. No toolset exists until the owner confirms the draft.
export function draftScope(workspaceId: string, toolsetId: string) {
    const tenantId = RequestContext.currentTenantId()
    const organizationId = RequestContext.getOrganizationId()
    const userId = RequestContext.currentUserId()
    if (!userId || !tenantId || !organizationId) throw invalidSetup()
    return {
        tenantId,
        organizationId,
        userId,
        workspaceId,
        toolsetId,
        serverName: '',
        stateHash: Like('setup:%'),
        expiresAt: MoreThan(new Date())
    }
}

export async function discardDrafts(manager: EntityManager, specific?: ReturnType<typeof draftScope>) {
    await manager.transaction(async (tx) => {
        const sessions = await tx.find(McpConsumerOAuthSession, {
            where: specific ?? { stateHash: Like('setup:%'), expiresAt: LessThan(new Date()) },
            lock: { mode: 'pessimistic_write' },
            take: 100
        })
        if (!sessions.length) return
        await tx.delete(McpConsumerOAuthCredential, { toolsetId: In(sessions.map((s) => s.toolsetId)) })
        await tx.delete(McpConsumerOAuthSession, { id: In(sessions.map((s) => s.id)) })
    })
}
