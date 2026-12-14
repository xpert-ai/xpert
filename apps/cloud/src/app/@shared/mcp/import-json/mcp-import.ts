import { IXpertToolset, MCPServerType, TMCPServer, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { hasMcpUrlCredentials, mcpSetupServer } from '../mcp-server-config'

type JsonObject = {
  [key: string]: unknown
}

type StringMap = {
  [key: string]: string
}

export type ImportRow = {
  name: string
  toolset?: Partial<IXpertToolset>
  error?: string
  automatic?: boolean
  ignored?: string[]
}

export function parseMcpImport(source: string): ImportRow[] {
  const value: unknown = JSON.parse(source)
  const servers = isJsonObject(value) && (value.mcpServers ?? value.servers)
  if (!isJsonObject(servers) || !Object.keys(servers).length) {
    throw new Error('MCP JSON must include mcpServers or servers')
  }
  return Object.entries(servers).map(([name, raw]) => {
    try {
      if (!name.trim() || !isJsonObject(raw)) throw new Error('InvalidServer')
      const config = normalizeMCPServer(raw)
      const ignored = Object.keys(raw).filter(
        (key) => key !== 'transport' && !Object.prototype.hasOwnProperty.call(config, key)
      )
      const server = mcpSetupServer(config, ignored)
      if (isJsonObject(raw.auth)) {
        for (const key of Object.keys(raw.auth)) {
          if (!Object.prototype.hasOwnProperty.call(server.auth, key)) ignored.push(`auth.${key}`)
        }
      }
      sanitizeImportedCredentials(server, ignored)
      return {
        name,
        automatic: !raw.type && !raw.transport && server.type === MCPServerType.HTTP,
        ignored,
        toolset: {
          name,
          category: XpertToolsetCategoryEnum.MCP,
          type: server.type,
          schema: JSON.stringify({ mcpServers: { '': server } })
        }
      }
    } catch (error) {
      return { name, error: error instanceof Error ? error.message : 'InvalidServer' }
    }
  })
}

export function createMCPToolsetFromJson(source: string) {
  const rows = parseMcpImport(source)
  if (rows.length !== 1 || !rows[0].toolset) throw new Error(rows[0]?.error || 'Select one MCP server')
  return rows[0].toolset
}

function headerTemplate(value: string) {
  return value.replace(/\$\{([A-Za-z_][A-Za-z_0-9]*)\}/g, '{{env.$1}}')
}

// A custom header can carry a credential under any name. Only keep literal negotiation headers.
const literalHeaders = new Set(['accept', 'accept-language', 'content-type'])

function sanitizeImportedCredentials(server: TMCPServer, ignored: string[]) {
  const reference = /^(?:(?:Bearer|Basic)\s+)?\{\{env\.[A-Za-z_][A-Za-z_0-9]*\}\}$/i
  const apiKey = server.auth?.type === 'api_key' ? server.auth : undefined
  if (apiKey && !reference.test(apiKey.value)) {
    apiKey.value = ''
    ignored.push('auth.value')
  }
  const keyHeader = apiKey?.headerName.trim().toLowerCase()
  for (const [key, value] of Object.entries(server.headers ?? {})) {
    const name = key.toLowerCase()
    if (reference.test(value) || (literalHeaders.has(name) && name !== keyHeader)) continue
    // Only manual header mode exposes missing values for re-entry in the setup form.
    if (!server.auth || server.auth.type === 'manual_header') server.headers[key] = ''
    else delete server.headers[key]
    ignored.push(`headers.${key}`)
  }
  for (const [key, value] of Object.entries(server.env ?? {})) {
    if (!/authorization|cookie|token|secret|password|credential|(?:api|access|private)[_-]?key/i.test(key)) continue
    const variable = headerTemplate(value)
    server.env[key] = reference.test(variable) ? variable : ''
    if (!server.env[key]) ignored.push(`env.${key}`)
  }
}

function readAuth(value: unknown): TMCPServer['auth'] {
  if (!isJsonObject(value)) throw new Error('InvalidAuth')
  if (value.type === 'oauth' && (value.binding === 'user' || value.binding === 'organization')) {
    const scopes = readStringArray(value.scopes)
    if (value.scopes != null && !scopes) throw new Error('InvalidAuth')
    return { type: 'oauth', binding: value.binding, ...(scopes ? { scopes } : {}) }
  }
  if (value.type === 'none' || value.type === 'manual_header') return { type: value.type }
  if (value.type === 'api_key' && typeof value.headerName === 'string' && typeof value.value === 'string') {
    return { type: 'api_key', headerName: value.headerName, value: headerTemplate(value.value) }
  }
  throw new Error('InvalidAuth')
}

function normalizeMCPServer(value: JsonObject): TMCPServer {
  if (value.command != null && value.url != null) throw new Error('InvalidTransport')
  const explicit = value.type ?? value.transport
  const type = explicit == null ? inferMCPServerType(value) : readMCPServerType(explicit)
  if (!type || (value.transport != null && readMCPServerType(value.transport) !== type))
    throw new Error('InvalidTransport')
  const remote = type === MCPServerType.HTTP || type === MCPServerType.SSE
  if (remote && (!readString(value.url)?.trim() || value.command || value.initScripts || value.files))
    throw new Error('InvalidServer')
  if (type === MCPServerType.STDIO && !readString(value.command)?.trim()) throw new Error('InvalidServer')
  const server: TMCPServer = { type }
  if (value.auth != null) server.auth = readAuth(value.auth)
  if (server.auth?.type === 'oauth' && type !== MCPServerType.HTTP) throw new Error('InvalidAuth')
  const command = readString(value.command)
  if (command) {
    server.command = command
  }
  const args = readStringArray(value.args)
  if (value.args != null && !args) throw new Error('InvalidServer')
  if (args) {
    server.args = args
  }
  const env = readStringMap(value.env)
  if (env) {
    server.env = env
  }
  const encoding = readString(value.encoding)
  if (encoding) {
    server.encoding = encoding
  }
  const encodingErrorHandler = readString(value.encodingErrorHandler)
  if (encodingErrorHandler) {
    server.encodingErrorHandler = encodingErrorHandler
  }
  const url = readString(value.url)
  if (url) {
    if (hasMcpUrlCredentials(url)) throw new Error('InvalidAuth')
    server.url = url
  }
  const headers = readStringMap(value.headers)
  if (headers) {
    server.headers = Object.fromEntries(Object.entries(headers).map(([key, v]) => [key, headerTemplate(v)]))
  }
  const useNodeEventSource = readBoolean(value.useNodeEventSource)
  if (useNodeEventSource !== null) {
    server.useNodeEventSource = useNodeEventSource
  }
  const automaticSSEFallback = readBoolean(value.automaticSSEFallback)
  if (automaticSSEFallback !== null) {
    server.automaticSSEFallback = automaticSSEFallback
  }
  const defaultToolTimeout = readPositiveNumber(value.defaultToolTimeout)
  if (defaultToolTimeout) {
    server.defaultToolTimeout = defaultToolTimeout
  }
  copyFiles(value, server)
  const toolNamePrefix = readString(value.toolNamePrefix)
  if (toolNamePrefix) {
    server.toolNamePrefix = toolNamePrefix
  }
  const initScripts = readString(value.initScripts)
  if (initScripts) {
    server.initScripts = initScripts
  }
  copyReconnect(value, server)

  return server
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readMCPServerType(value: unknown): MCPServerType | null {
  if (value === 'streamableHttp' || value === 'streamable-http' || value === 'streamable_http')
    return MCPServerType.HTTP
  if (
    value === MCPServerType.SSE ||
    value === MCPServerType.HTTP ||
    value === MCPServerType.STDIO ||
    value === MCPServerType.CODE
  ) {
    return value
  }
  return null
}

function inferMCPServerType(value: JsonObject): MCPServerType | null {
  if (typeof value.command === 'string') {
    return MCPServerType.STDIO
  }
  if (typeof value.url === 'string') {
    return MCPServerType.HTTP
  }
  return null
}

function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function readStringArray(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : null
}

function readStringMap(value: unknown): StringMap | null {
  if (value == null) return null
  if (!isJsonObject(value)) throw new Error('InvalidServer')

  const result: StringMap = Object.create(null)
  for (const name of Object.keys(value)) {
    const item = value[name]
    if (typeof item === 'string') {
      result[name] = item
    } else throw new Error('InvalidServer')
  }

  return Object.keys(result).length ? result : null
}

function readBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function readPositiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function copyFiles(source: JsonObject, target: TMCPServer) {
  const value = source.files
  if (!Array.isArray(value)) {
    return
  }

  const files = value.flatMap((file) =>
    isJsonObject(file) && typeof file.name === 'string' && typeof file.content === 'string'
      ? [{ name: file.name, content: file.content }]
      : []
  )

  if (files.length) {
    target.files = files
  }
}

function copyReconnect(source: JsonObject, target: TMCPServer) {
  const value = source.reconnect
  if (!isJsonObject(value)) {
    return
  }

  const reconnect: NonNullable<TMCPServer['reconnect']> = {}
  if (typeof value.enabled === 'boolean') {
    reconnect.enabled = value.enabled
  }
  if (typeof value.maxAttempts === 'number' && Number.isFinite(value.maxAttempts)) {
    reconnect.maxAttempts = value.maxAttempts
  }
  if (typeof value.delayMs === 'number' && Number.isFinite(value.delayMs)) {
    reconnect.delayMs = value.delayMs
  }

  if (Object.keys(reconnect).length) {
    target.reconnect = reconnect
  }
}
