import { IXpertToolset, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { describeService, identities } from './mcp-service'

describe('MCP service details', () => {
  const service: IXpertToolset = {
    name: 'Docs',
    type: 'http',
    category: XpertToolsetCategoryEnum.MCP,
    schema: JSON.stringify({
      mcpServers: {
        '': { type: 'http', url: 'https://example.test/hidden?key=secret', auth: { type: 'oauth', binding: 'user' } },
        team: { type: 'http', auth: { type: 'oauth', binding: 'organization' } }
      }
    }),
    options: { disableToolDefault: true },
    tools: [{ name: 'read', disabled: false }, { name: 'write', disabled: true }, { name: 'unknown' }]
  }
  it('uses the host for display, keeps unnamed servers and separates user and organization sign-in', () => {
    const entries = identities(service)
    expect(entries.map((s) => s.identity)).toEqual(['UserIdentity', 'OrgIdentity'])
    expect(entries[0]).toMatchObject({ key: '', host: 'example.test' })
    const row = describeService(service, [
      { ...entries[0], status: 'expired' },
      { ...entries[1], status: 'connected' }
    ])
    expect(row.state).toBe('Expired')
    expect(row.attention).toBe(true)
    expect(row.tools.map((t) => t.name)).toEqual(['read'])
  })
  it('presents pending, connected and legacy services separately', () => {
    const [entry] = identities(service)
    expect(describeService(service, [{ ...entry, status: 'pending' }]).state).toBe('WaitingLogin')
    expect(describeService(service, [{ ...entry, status: 'connected' }]).attention).toBe(false)
    const legacy = identities({ ...service, schema: JSON.stringify({ servers: { docs: { type: 'sse' } } }) })
    expect(describeService(service, legacy).state).toBe('Legacy')
    expect(describeService(service, identities({ ...service, schema: '{' })).state).toBe('InvalidServer')
  })
})
