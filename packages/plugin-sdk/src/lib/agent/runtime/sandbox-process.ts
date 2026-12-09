import { createRuntimeCapability } from '../../core/runtime-capability'
import type { SandboxPrivateFilesHandle, SandboxProcessPrivateFiles } from '../../sandbox/private-files'
import type { SandboxProcessOutcome } from '../../sandbox/managed-service'

/** Durable ownership of one process in an authorized sandbox instance. */
export interface AgentSandboxReceipt {
  version: 1
  invocationId: string
  processId: string
  environmentId: string
  workspacePath: string
  executionDirectory: string
}

/** Process observations describe infrastructure state, never business acceptance. */
export type AgentSandboxObservation =
  /** The original process is proven not to have started; replay is not authorized. */
  | SandboxProcessOutcome
  /** The process remains active in its authorized environment. */
  | { state: 'running' }
  /** Process termination is confirmed by the execution environment. */
  | { state: 'exited'; exitCode: number }
  /** No reliable observation is available; replay is not authorized. */
  | { state: 'unknown' }

/** Scoped process and file access; invocation ownership is revalidated for every operation. */
export interface AgentSandboxProcess {
  privateFiles?: SandboxProcessPrivateFiles<AgentSandboxReceipt>
  prepare(invocationId: string): Promise<AgentSandboxReceipt>
  /** Executable, environment and deadline come from the pinned deployment. */
  start(
    receipt: AgentSandboxReceipt,
    args: string[],
    checkpoint: () => Promise<void>,
    options?: { privateFiles?: SandboxPrivateFilesHandle }
  ): Promise<AgentSandboxObservation>
  inspect(receipt: AgentSandboxReceipt): Promise<AgentSandboxObservation>
  stop(receipt: AgentSandboxReceipt): Promise<AgentSandboxObservation>
  logs(receipt: AgentSandboxReceipt, maxBytes: number): Promise<{ stdout: string; stderr: string; truncated: boolean }>
  /** Paths are relative to the invocation's execution directory. */
  readFile(
    receipt: AgentSandboxReceipt,
    path: string,
    maxBytes: number
  ): Promise<{ buffer: Uint8Array; sha256: string }>
  /** Null is create-only; a hash is compare-and-swap. */
  writeFile(
    receipt: AgentSandboxReceipt,
    path: string,
    content: Uint8Array,
    expectedHash: string | null
  ): Promise<{ sha256: string }>
}

export const AgentSandboxProcessCapability = createRuntimeCapability<AgentSandboxProcess>(
  'platform.agent_runtime.sandbox_process'
)
