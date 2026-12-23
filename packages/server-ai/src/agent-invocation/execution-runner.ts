import type { AgentExecutionRunner, AgentInvocationScope } from '@xpert-ai/plugin-sdk'

// Nest injection token for the optional host-managed process runner.
export const AGENT_EXECUTION_RUNNER = Symbol('AGENT_EXECUTION_RUNNER')

export interface AgentExecutionRunnerFactory {
    /** Capture the persisted identity. Launch and I/O require subsequent authorization. */
    createScopedRunner(scope: Readonly<AgentInvocationScope>): AgentExecutionRunner
}
