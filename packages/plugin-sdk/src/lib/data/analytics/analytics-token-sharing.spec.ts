import { DefaultRuntimeCapabilityRegistry } from '../../core/runtime-capability'
import { DataSourceRuntimeCapability } from '../datasource/workbench'
import { authorizeDataSourceTokenSharing } from './analytics-token-sharing'

const context = {
  actor: { tenantId: 'tenant', organizationId: 'organization', userId: 'issuer' },
  source: { kind: 'data-source', dataSourceId: 'trusted-connection' } as const
}

function fixture() {
  const api = {
    list: jest.fn(async () => []),
    open: jest.fn(async () => {
      throw new Error('Authorization must not open a connection')
    }),
    assertManage: jest.fn(async () => ({ revision: 'config-v1' }))
  }
  const runtime = new DefaultRuntimeCapabilityRegistry().register(DataSourceRuntimeCapability, api)
  return { api, runtime }
}

describe('database Token sharing authorization', () => {
  it('uses the trusted actor/source and retrieves current configuration on every authorization', async () => {
    const { api, runtime } = fixture()
    await expect(authorizeDataSourceTokenSharing(runtime, context)).resolves.toEqual({ sourceVersion: 'config-v1' })
    api.assertManage.mockResolvedValueOnce({ revision: 'config-v2' })
    await expect(authorizeDataSourceTokenSharing(runtime, context)).resolves.toEqual({ sourceVersion: 'config-v2' })
    expect(api.assertManage.mock.calls).toEqual([
      [{ actor: context.actor, dataSourceId: context.source.dataSourceId }],
      [{ actor: context.actor, dataSourceId: context.source.dataSourceId }]
    ])
    expect(api.list).not.toHaveBeenCalled()
    expect(api.open).not.toHaveBeenCalled()
  })

  it('propagates management revocation without falling back to read access', async () => {
    const { api, runtime } = fixture()
    await authorizeDataSourceTokenSharing(runtime, context)
    const revoked = new Error('Management revoked')
    api.assertManage.mockRejectedValueOnce(revoked)
    await expect(authorizeDataSourceTokenSharing(runtime, context)).rejects.toBe(revoked)
    expect(api.open).not.toHaveBeenCalled()
  })

  it.each([
    { kind: 'definition', definitionId: 'definition', versionId: 'version' } as const,
    { kind: 'artifact', artifactId: 'artifact', versionId: 'version' } as const
  ])('rejects $kind sources before resolving a database capability', async (source) => {
    const { api, runtime } = fixture()
    const require = jest.spyOn(runtime, 'require')
    await expect(authorizeDataSourceTokenSharing(runtime, { ...context, source })).rejects.toThrow(
      'ANALYTICS_SOURCE_UNAVAILABLE'
    )
    expect(require).not.toHaveBeenCalled()
    expect(api.assertManage).not.toHaveBeenCalled()
  })

  it.each([undefined, null, 'unsupported'])(
    'rejects an older or incompatible management interface: %s',
    async (assertManage) => {
      const open = jest.fn()
      // String-key registration models an older host without claiming the current API type.
      const runtime = new DefaultRuntimeCapabilityRegistry().register(DataSourceRuntimeCapability.id, {
        open,
        assertManage
      })
      await expect(authorizeDataSourceTokenSharing(runtime, context)).rejects.toThrow(
        'ANALYTICS_TOKEN_SHARING_UNAVAILABLE'
      )
      expect(open).not.toHaveBeenCalled()
    }
  )

  it('rejects a host without the database runtime capability', async () => {
    await expect(authorizeDataSourceTokenSharing(new DefaultRuntimeCapabilityRegistry(), context)).rejects.toThrow(
      "Runtime capability 'platform.datasource.workbench' is not available"
    )
  })
})
