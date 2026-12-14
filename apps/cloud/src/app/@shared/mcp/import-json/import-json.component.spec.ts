import { MCPServerType, XpertToolsetCategoryEnum } from '@cloud/app/@core'
import { createMCPToolsetFromJson, parseMcpImport } from './mcp-import'

describe('createMCPToolsetFromJson', () => {
  it('creates a stdio MCP toolset from mcpServers JSON', () => {
    const toolset = createMCPToolsetFromJson(`{
      "mcpServers": {
        "edgeone-pages-mcp-server": {
          "command": "npx",
          "args": [
            "edgeone-pages-mcp"
          ]
        }
      }
    }`)

    expect(toolset.name).toBe('edgeone-pages-mcp-server')
    expect(toolset.category).toBe(XpertToolsetCategoryEnum.MCP)
    expect(toolset.type).toBe(MCPServerType.STDIO)
    expect(JSON.parse(toolset.schema)).toEqual({
      mcpServers: {
        '': {
          type: MCPServerType.STDIO,
          command: 'npx',
          args: ['edgeone-pages-mcp']
        }
      }
    })
  })

  it('imports a URL-only MCP server using HTTP first', () => {
    const toolset = createMCPToolsetFromJson(`{
      "mcpServers": {
        "legacy-remote": {
          "url": "https://example.com/sse"
        }
      }
    }`)

    expect(toolset.type).toBe(MCPServerType.HTTP)
    expect(JSON.parse(toolset.schema)).toEqual({
      mcpServers: {
        '': {
          type: MCPServerType.HTTP,
          url: 'https://example.com/sse'
        }
      }
    })
  })

  it('rejects JSON without an MCP server map', () => {
    expect(() => createMCPToolsetFromJson('{"name":"not mcp"}')).toThrow('MCP JSON must include mcpServers or servers')
  })
})

describe('MCP import preview', () => {
  const read = (server: object) =>
    JSON.parse(createMCPToolsetFromJson(JSON.stringify({ servers: { demo: server } })).schema).mcpServers['']
  const url = 'https://example.com/mcp'
  it('retains the published transport and maps the variable to the workspace without resolving secrets', () => {
    expect(read({ url, type: 'streamableHttp', headers: { Authorization: 'Bearer ${XPERT_MCP_API_KEY}' } })).toEqual({
      url,
      type: 'http',
      headers: { Authorization: 'Bearer {{env.XPERT_MCP_API_KEY}}' }
    })
  })
  it('does not override explicit SSE or disablement of fallback', () => {
    expect(read({ url, transport: 'sse' }).type).toBe('sse')
    expect(read({ url, transport: 'http', automaticSSEFallback: false }).automaticSSEFallback).toBe(false)
  })
  it('keeps every row including invalid entries and flags unknown fields', () => {
    const rows = parseMcpImport(
      JSON.stringify({ servers: { a: { url }, b: { type: 'custom', url }, c: { url, unsupported: 1 }, d: null } })
    )
    expect(rows.map((r) => r.name)).toEqual(['a', 'b', 'c', 'd'])
    expect(rows[0].automatic).toBe(true)
    expect(rows[1].error).toBe('InvalidTransport')
    expect(rows[2].ignored).toEqual(['unsupported'])
    expect(rows[3].error).toBeTruthy()
  })
  it('keeps OAuth intent but never imports tokens or connector bindings', () => {
    expect(
      read({ url, auth: { type: 'oauth', binding: 'user', scopes: ['read'], access_token: 'ignore' } }).auth
    ).toEqual({ type: 'oauth', binding: 'user', scopes: ['read'] })
    expect(() => read({ url, auth: { type: 'connector', bindingId: 'foreign' } })).toThrow('InvalidAuth')
  })
  it('flags inherited property names as ignored on both the server and its authorization', () => {
    const [row] = parseMcpImport(
      JSON.stringify({
        servers: {
          demo: { url, constructor: 'ignored', auth: { type: 'oauth', binding: 'user', toString: 'ignored' } }
        }
      })
    )
    expect(row.ignored).toEqual(['constructor', 'auth.toString'])
    expect(JSON.parse(row.toolset.schema).mcpServers['']).toEqual({
      type: 'http',
      url,
      auth: { type: 'oauth', binding: 'user' }
    })
  })
  it.each(['api_key', 'API-Key', 'access%5Ftoken', 'auth', 'clientSecret', 'password'])(
    'rejects credential parameter %s without including its value in the preview',
    (param) => {
      const rows = parseMcpImport(JSON.stringify({ servers: { demo: { url: url + '?page=1&' + param + '=example' } } }))
      expect(rows).toEqual([{ name: 'demo', error: 'InvalidAuth' }])
    }
  )
  it('flags and omits all OAuth headers while keeping the binding, scopes and non-secret query string', () => {
    const auth = { type: 'oauth', binding: 'user', scopes: ['read'] }
    const server = {
      url: url + '?region=cn',
      auth,
      headers: { Accept: 'application/json', Authorization: 'Bearer {{env.TOKEN}}' }
    }
    const [row] = parseMcpImport(JSON.stringify({ servers: { demo: server } }))
    expect(row.ignored).toEqual(['headers.Accept', 'headers.Authorization'])
    expect(JSON.parse(row.toolset.schema).mcpServers['']).toEqual({ type: 'http', url: server.url, auth })
  })
  it('clears embedded credentials, flags ignored fields and retains variable references', () => {
    const rows = parseMcpImport(
      JSON.stringify({
        servers: {
          key: { url, auth: { type: 'api_key', headerName: 'X-Key', value: 'private' } },
          header: { url, headers: { Authorization: 'Bearer private', Accept: 'application/json' } },
          oauth: { url, auth: { type: 'oauth', binding: 'user', refresh_token: 'private' } },
          local: { command: 'node', env: { SERVICE_TOKEN: 'private', REGION: 'cn' } },
          embedded: { url: 'https://user:private@example.test/mcp' }
        }
      })
    )
    expect(JSON.stringify(rows)).not.toContain('private')
    expect(rows.map((r) => r.ignored)).toEqual([
      ['auth.value'],
      ['headers.Authorization'],
      ['auth.refresh_token'],
      ['env.SERVICE_TOKEN'],
      undefined
    ])
    expect(rows[1].toolset.schema).toContain('application/json')
    expect(rows[4].error).toBe('InvalidAuth')
    expect(read({ url, auth: { type: 'api_key', headerName: 'X-Auth', value: '${MCP_API_KEY}' } }).auth.value).toBe(
      '{{env.MCP_API_KEY}}'
    )
  })
  it('refuses conflicting inputs rather than silently running a command', () => {
    expect(() => read({ url, command: 'node' })).toThrow()
    expect(() => read({ url, type: 'http', transport: 'sse' })).toThrow()
  })
  it('clears literal custom headers with or without explicit manual authentication', () => {
    const headers = {
      'X-Key': 'example-credential',
      'X-Vendor': 'example-credential',
      'X-Account': '${ACCOUNT}',
      'x-auth': 'Bearer {{env.AUTH}}',
      Accept: 'application/json',
      'content-Type': 'application/json'
    }
    const rows = parseMcpImport(
      JSON.stringify({
        servers: { manual: { url, auth: { type: 'manual_header' }, headers }, implicit: { url, headers } }
      })
    )
    expect(JSON.stringify(rows)).not.toContain('example-credential')
    for (const row of rows) {
      expect(row.ignored).toEqual(['headers.X-Key', 'headers.X-Vendor'])
      expect(JSON.parse(row.toolset.schema).mcpServers[''].headers).toEqual({
        ...headers,
        'X-Key': '',
        'X-Vendor': '',
        'X-Account': '{{env.ACCOUNT}}'
      })
    }
  })
  it('treats a declared API key header as sensitive regardless of casing or header name', () => {
    const server = read({
      url,
      auth: { type: 'api_key', headerName: 'ACCEPT', value: '${API_KEY}' },
      headers: { Accept: 'example-credential' }
    })
    expect(server.headers).not.toHaveProperty('Accept')
    expect(server.auth.value).toBe('{{env.API_KEY}}')
  })
  it.each(['type', 'transport'])('rejects URL plus command with explicit STDIO %s without losing other rows', (key) => {
    const rows = parseMcpImport(
      JSON.stringify({ mcpServers: { conflict: { [key]: 'stdio', command: 'node', url }, valid: { url } } })
    )
    expect(rows[0]).toEqual({ name: 'conflict', error: 'InvalidTransport' })
    expect(rows[1].toolset.type).toBe(MCPServerType.HTTP)
    expect(read({ [key]: 'stdio', command: 'node' }).type).toBe(MCPServerType.STDIO)
  })
})
