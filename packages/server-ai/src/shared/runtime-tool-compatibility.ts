import type { AgentRuntimeCapabilities } from '@xpert-ai/plugin-sdk'
import type { ModelExecutionEnvironment } from '@xpert-ai/contracts'
import { supportsCliVersion } from './cli-version-compatibility'

/** Adapter compatibility does not select an executable or authorize its use. */
export function supportsRuntimeTool(
    capabilities: AgentRuntimeCapabilities,
    tool: { id: string; version: string },
    environment: ModelExecutionEnvironment['type']
): boolean {
    return (
        capabilities.executionTools?.some(
            (supported) =>
                supported.id === tool.id &&
                supported.environments.includes(environment) &&
                supportsCliVersion(supported.versions, tool.version)
        ) ?? false
    )
}
