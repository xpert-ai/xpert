import { createHash } from 'node:crypto'
import type { IXpertToolset, TMCPSchema, TMCPServer } from '@xpert-ai/contracts'
import type { McpConsumerTool } from '../tools/mcp-consumer-tool-schema'

/** Ignore object key order, but preserve arrays, argument types and security metadata. */
export function fingerprint(value: unknown) {
    const json = JSON.stringify(value, (_key, item: unknown) =>
        item && typeof item === 'object' && !Array.isArray(item)
            ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
            : item
    )
    return createHash('sha256').update(json).digest('hex')
}

export function targetFingerprint(item: Pick<IXpertToolset, 'schema'>) {
    const schema: TMCPSchema = JSON.parse(item.schema)
    return fingerprint(schema.servers ?? schema.mcpServers)
}

// Pin the consent prompt to the specific OAuth resource, including its binding and requested scopes.
export function oauthRevision(toolsetId: string, serverName: string, server: TMCPServer) {
    return fingerprint([toolsetId, serverName, server.url, server.auth])
}

export function toolFingerprint(server: string, tool: McpConsumerTool) {
    return fingerprint({
        server,
        name: tool.name,
        description: tool.description ?? '',
        input: tool.inputSchema,
        output: tool.outputSchema,
        annotations: tool.annotations,
        execution: tool.execution,
        meta: tool._meta
    })
}
