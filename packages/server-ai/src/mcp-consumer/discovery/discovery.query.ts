import { Query } from '@nestjs/cqrs'
import type { IXpertToolset, TMcpConsumerAuth } from '@xpert-ai/contracts'
import { z } from 'zod/v3'

export const mcpTarget = z.union([
    z.string().uuid(),
    z.string().regex(/^(?:provider:[\w./:-]{1,180}|(?:template|setup):[\w./-]{1,180})$/)
])

// Only advertise canonical HTTPS resources without credentials or transient parameters.
export function publicMcpEndpoint(value?: string) {
    if (!value || !URL.canParse(value)) return
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url.href
}

export type ServiceChoice = {
    id: string
    name: string
    action: 'ready' | 'configure' | 'authorize' | 'authorize-organization' | 'connector' | 'ask-admin'
    serverName?: string
    revision?: string
    bindingId?: string
    host?: string
    url?: string
    canShare?: boolean
    connector?: { provider: string; bindingId?: string; connected: boolean }
    authType?: TMcpConsumerAuth['type']
    scopes?: string[]
}

export type McpCandidate = Pick<ServiceChoice, 'id' | 'name' | 'url' | 'connector' | 'authType'>
export class McpTemplatesQuery extends Query<McpCandidate[]> {}
export class McpConnectorsQuery extends Query<{
    candidates: McpCandidate[]
    bindings: { id: string; provider: string; connected: boolean; canManage: boolean }[]
}> {
    constructor(
        readonly assistantId: string,
        readonly workspaceId: string
    ) {
        super()
    }
}

export type DiscoveryScope = {
    workspaceId: string
    xpertId: string
    projectId?: string
    userId: string
    tenantId: string
    organizationId: string
}

export class McpDiscoveryQuery extends Query<{
    services: ServiceChoice[]
    selected?: IXpertToolset
}> {
    constructor(
        readonly scope: DiscoveryScope,
        readonly targetId?: string,
        readonly query?: string
    ) {
        super()
    }
}
