import { createRuntimeCapability, DefaultRuntimeCapabilityRegistry } from '../core/runtime-capability'
import {
  ConnectorActionsRuntimeCapability,
  type ConnectorActionsApi,
  type ConnectorActionProvider,
  type ConnectorStrategyRuntime
} from './index'

describe('Connector actions', () => {
  it('resolves the host API from an independently created plugin capability key', async () => {
    expect(ConnectorActionsRuntimeCapability.id).toBe('platform.connector.actions')

    const api: ConnectorActionsApi = {
      listActions: jest.fn(async () => ({
        bindingId: 'binding-1',
        connectorId: 'binding-1',
        connectorVersion: 'version-1',
        provider: 'mail',
        actions: [{ name: 'fetchIncrementalMessages' }]
      })),
      invoke: jest.fn(),
      forAssistant: jest.fn()
    }

    const registry = new DefaultRuntimeCapabilityRegistry()
    registry.register(ConnectorActionsRuntimeCapability, api)

    const pluginKey = createRuntimeCapability<ConnectorActionsApi>('platform.connector.actions')
    const resolved = registry.require(pluginKey)
    expect(resolved).toBe(api)
    await expect(resolved.listActions({ provider: 'mail' })).resolves.toMatchObject({
      actions: [{ name: 'fetchIncrementalMessages' }]
    })
  })

  it('supports optional actions on ConnectorStrategyRuntime', async () => {
    const actions: ConnectorActionProvider = {
      list: () => [
        { name: 'fetchIncrementalMessages' },
        { name: 'sendEmail', description: 'Send mail', inputSchema: { type: 'object' } }
      ],
      invoke: async (action, input, context) => ({
        action,
        input,
        bindingId: context.bindingId,
        provider: context.provider
      })
    }

    const strategy: ConnectorStrategyRuntime = {
      definition: {
        provider: 'mail',
        label: { en_US: 'Mail', zh_Hans: '邮箱' },
        authMethods: [{ id: 'imap_smtp', type: 'api_key', label: 'IMAP/SMTP', credentials: { fields: [] } }]
      },
      actions
    }

    expect(strategy.actions?.list()).toEqual([
      { name: 'fetchIncrementalMessages' },
      { name: 'sendEmail', description: 'Send mail', inputSchema: { type: 'object' } }
    ])
    const output = await strategy.actions?.invoke(
      'fetchIncrementalMessages',
      { folder: 'INBOX' },
      {
        scope: { tenantId: 't1', organizationId: 'o1' },
        bindingId: 'b1',
        provider: 'mail',
        authMethodId: 'imap_smtp',
        credentials: { password: 'secret' }
      }
    )
    expect(output).toEqual({
      action: 'fetchIncrementalMessages',
      input: { folder: 'INBOX' },
      bindingId: 'b1',
      provider: 'mail'
    })
  })
})
