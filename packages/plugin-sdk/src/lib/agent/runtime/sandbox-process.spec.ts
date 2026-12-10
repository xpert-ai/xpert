import { DefaultRuntimeCapabilityRegistry } from '../../core/runtime-capability'
import { AgentSandboxProcessCapability, type AgentSandboxProcess } from './sandbox-process'
import { PluginSandboxOperationsCapability } from '../../sandbox/plugin-operations'

describe('sandbox capability identity across SDK copies', () => {
  const implementation = (): AgentSandboxProcess => ({
    prepare: jest.fn(),
    start: jest.fn(),
    inspect: jest.fn(),
    stop: jest.fn(),
    logs: jest.fn(),
    readFile: jest.fn(),
    writeFile: jest.fn()
  })

  it('resolves separately loaded capability keys to the original scoped implementation', () => {
    const process = implementation()
    const operations = { createScopedApi: jest.fn() }
    const registry = new DefaultRuntimeCapabilityRegistry()
      .register(AgentSandboxProcessCapability, process)
      .register(PluginSandboxOperationsCapability, operations)
    jest.isolateModules(() => {
      const processCopy = jest.requireActual<typeof import('./sandbox-process')>('./sandbox-process')
      const operationsCopy = jest.requireActual<typeof import('../../sandbox/plugin-operations')>(
        '../../sandbox/plugin-operations'
      )
      expect(processCopy.AgentSandboxProcessCapability).not.toBe(AgentSandboxProcessCapability)
      expect(operationsCopy.PluginSandboxOperationsCapability).not.toBe(PluginSandboxOperationsCapability)
      expect(registry.require(processCopy.AgentSandboxProcessCapability)).toBe(process)
      expect(registry.require(operationsCopy.PluginSandboxOperationsCapability)).toBe(operations)
    })
    expect(operations.createScopedApi).not.toHaveBeenCalled()
  })

  it('does not share process APIs between independently populated invocation registries', () => {
    const first = implementation(),
      second = implementation()
    const a = new DefaultRuntimeCapabilityRegistry().register(AgentSandboxProcessCapability, first)
    const b = new DefaultRuntimeCapabilityRegistry().register(AgentSandboxProcessCapability, second)
    const unavailable = new DefaultRuntimeCapabilityRegistry()
    expect(a.require(AgentSandboxProcessCapability)).toBe(first)
    expect(b.require(AgentSandboxProcessCapability)).toBe(second)
    expect(unavailable.has(AgentSandboxProcessCapability)).toBe(false)
    expect(unavailable.get(AgentSandboxProcessCapability)).toBeUndefined()
    expect(() => unavailable.require(AgentSandboxProcessCapability)).toThrow('not available')
  })
})
