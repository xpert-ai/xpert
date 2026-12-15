import { DefaultRuntimeCapabilityRegistry } from '../core/runtime-capability'
import {
  ConnectorInvocationRuntimeCapability,
  type ConnectorInvocationRuntimeApi,
  type ConnectorOperationProvider,
  type ConnectorStrategyRuntime
} from './index'

describe('ConnectorInvocationRuntimeCapability and operations contracts', () => {
  it('registers ConnectorInvocationRuntimeCapability under platform.connector.invocation', () => {
    expect(ConnectorInvocationRuntimeCapability.id).toBe('platform.connector.invocation')

    const api: ConnectorInvocationRuntimeApi = {
      listOperations: jest.fn(async () => ({
        bindingId: 'binding-1',
        connectorId: 'binding-1',
        connectorVersion: 'version-1',
        provider: 'mail',
        operations: [{ name: 'fetchIncrementalMessages' }]
      })),
      invoke: jest.fn(),
      forBackgroundAssistant: jest.fn()
    }

    const registry = new DefaultRuntimeCapabilityRegistry()
    registry.register(ConnectorInvocationRuntimeCapability, api)

    expect(registry.require(ConnectorInvocationRuntimeCapability)).toBe(api)
  })

  it('supports optional operations on ConnectorStrategyRuntime', async () => {
    const operations: ConnectorOperationProvider = {
      list: () => [
        { name: 'fetchIncrementalMessages' },
        { name: 'sendEmail', description: 'Send mail', inputSchema: { type: 'object' } }
      ],
      invoke: async (operation, input, context) => ({
        operation,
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
      operations
    }

    expect(strategy.operations?.list()).toEqual([
      { name: 'fetchIncrementalMessages' },
      { name: 'sendEmail', description: 'Send mail', inputSchema: { type: 'object' } }
    ])
    const output = await strategy.operations?.invoke(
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
      operation: 'fetchIncrementalMessages',
      input: { folder: 'INBOX' },
      bindingId: 'b1',
      provider: 'mail'
    })
  })
})
