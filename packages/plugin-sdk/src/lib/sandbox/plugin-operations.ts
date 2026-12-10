import { createRuntimeCapability } from '../core/runtime-capability'
import type { AgentSandboxObservation } from '../agent/runtime/sandbox-process'
import type { SandboxPrivateFilesHandle, SandboxProcessPrivateFiles } from './private-files'

/** Trusted installed-plugin operation ownership; no business project is implied. */
export interface PluginSandboxOperationScope {
  tenantId: string
  organizationId: string
  userId: string
  pluginName: string
}

/** Durable reference to the original managed process and environment. */
export interface PluginSandboxOperationReceipt {
  version: 1
  operationId: string
  processId: string
  environmentId: string
  provider: string
  workspacePath: string
}

/** Executable inputs originate in trusted plugin code, never user-supplied commands. */
export interface PluginSandboxOperationStart {
  command: string
  args: string[]
  environment?: { [name: string]: string }
  timeoutMs: number
  privateFiles?: SandboxPrivateFilesHandle
}

export interface PluginSandboxOperations extends SandboxProcessPrivateFiles<PluginSandboxOperationReceipt> {
  prepare(options: { operationId: string; provider: string }): Promise<PluginSandboxOperationReceipt>
  start(
    receipt: PluginSandboxOperationReceipt,
    options: PluginSandboxOperationStart,
    checkpoint: () => Promise<void>
  ): Promise<AgentSandboxObservation>
  inspect(receipt: PluginSandboxOperationReceipt): Promise<AgentSandboxObservation>
  stop(receipt: PluginSandboxOperationReceipt): Promise<AgentSandboxObservation>
  logs(
    receipt: PluginSandboxOperationReceipt,
    maxBytes: number
  ): Promise<{ stdout: string; stderr: string; truncated: boolean }>
}

export interface PluginSandboxOperationsApi {
  createScopedApi(scope: PluginSandboxOperationScope): PluginSandboxOperations
}

export const PluginSandboxOperationsCapability = createRuntimeCapability<PluginSandboxOperationsApi>(
  'platform.plugin.sandbox_operations'
)
