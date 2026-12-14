import { getEnabledTools, IMcpConsumerOAuthStatus, IXpertToolset, TMCPSchema, TMCPServer } from '@xpert-ai/contracts'

export type McpIdentity = {
  key: string
  server: TMCPServer
  host: string
  identity: string
  status?: IMcpConsumerOAuthStatus['status']
}
export function identities(item: IXpertToolset): McpIdentity[] {
  try {
    const schema: TMCPSchema = JSON.parse(item.schema)
    return Object.entries(schema.servers ?? schema.mcpServers).map(([key, server]) => {
      let host = ''
      if (server.url)
        try {
          host = new URL(server.url).host
        } catch {
          /* Legacy template URL */
        }
      const auth = server.auth
      const identity =
        auth?.type === 'oauth'
          ? auth.binding === 'organization'
            ? 'OrgIdentity'
            : 'UserIdentity'
          : auth?.type === 'connector'
            ? 'ConnectorIdentity'
            : auth?.type === 'api_key' || auth?.type === 'manual_header' || Object.keys(server.headers ?? {}).length
              ? 'KeyIdentity'
              : 'ServiceIdentity'
      return { key, host, identity, server }
    })
  } catch {
    return []
  }
}
export function signInLabel(status: McpIdentity['status']) {
  switch (status) {
    case 'connected':
      return 'Authorized'
    case 'expired':
      return 'Expired'
    case 'error':
      return 'StatusError'
    case 'pending':
      return 'WaitingLogin'
    default:
      return 'NeedsLogin'
  }
}

export function describeService(item: IXpertToolset, servers: McpIdentity[]) {
  const tools = getEnabledTools(item) ?? []
  const status = servers.find((s) => s.status && s.status !== 'connected')?.status
  const state = !servers.length
    ? 'InvalidServer'
    : status
      ? signInLabel(status)
      : servers.some((s) => s.server.type === 'sse')
        ? 'Legacy'
        : servers.some((s) => s.status === 'connected')
          ? 'Authorized'
          : 'Configured'
  return { item, servers, tools, state, attention: !['Configured', 'Authorized'].includes(state) }
}
export type McpServiceRow = ReturnType<typeof describeService>
