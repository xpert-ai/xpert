import type {
  CodingToolCatalogItem,
  ModelExecutionModel,
  ModelExecutionLimits,
  ModelExecutionProtocol,
  ModelFeature,
  CliPermissionMode
} from '@xpert-ai/contracts'
import { createRuntimeCapability } from '../../core/runtime-capability'

/** Configuration adapters describe secrets by reference; only the host materializes credentials. */
export const CLI_MODEL_TOKEN_REFERENCE = '${XPERT_EXECUTION_TOKEN}'
export interface CliModelConfiguration {
  args: string[]
  environment: Record<string, string>
  files: Array<{ name: string; content: string }>
}
export interface CliModelConfigurationInput {
  directory: string
  gatewayBaseUrl: string
  defaultModelId?: string
  models: Array<Pick<ModelExecutionModel, 'id' | 'protocols' | 'contextWindow' | 'outputTokenLimit' | 'parameters'>>
  /** @deprecated Legacy input only. Use the selected model's catalog metadata. */
  limits?: Partial<ModelExecutionLimits> & { maxOutputTokens?: number }
  managed: boolean
  /** Host-resolved CLI approval policy; omitted preserves the profile's default behavior. */
  permissionMode?: CliPermissionMode
}

/** Protocol identity for native CLI authorization with bounded user interactions. */
export type CliLoginProtocol =
  /** Codex-managed account protocol; only explicitly supported versions may select it. */
  'codex-app-server'

/** Installed trusted code; neither an executable path nor a model permission comes from this adapter. */
export interface CliModelProfile {
  id: string
  revision: string
  command: string
  protocol: Extract<ModelExecutionProtocol, 'openai_chat' | 'openai_responses' | 'anthropic_messages'>
  requiredCapabilities: ModelFeature[]
  /** Modes this profile explicitly implements; unsupported modes must not be silently ignored. */
  permissionModes?: readonly CliPermissionMode[]
  /** Native authentication stays in the owner Computer; the host never receives credentials. */
  native?: {
    /** Supported SemVer versions or ranges; prereleases require explicit admission. */
    versions: readonly string[]
    homeDirectory: string
    statusArguments: readonly string[]
    loginArguments: readonly string[]
    /** Structured authentication protocol supported by the pinned CLI version. */
    loginProtocol?: CliLoginProtocol
    logoutArguments: readonly string[]
    testArguments: readonly string[]
    configure(input: { home: string; permissionMode: CliPermissionMode }): CliModelConfiguration
  }
  chatBridge?: {
    /** Supported SemVer versions or ranges; prereleases require explicit admission. */
    versions: readonly string[]
    requiredCapabilities: ModelFeature[]
  }
  /** Optional host-managed background transport. Arguments are trusted profile code, never model input. */
  background?: {
    /** Supported SemVer versions or ranges; prereleases require explicit admission. */
    versions: readonly string[]
  } & (
    | { transport: 'opencode' }
    | {
        transport: 'jsonl'
        args: readonly string[]
        /** For CLIs without stdin prompt support. Host appends one literal argv value, never shell text. */
        promptArgument?: string
      }
  )
  /** Exact complete argv sequences that never need a model grant. */
  offlineArguments: readonly (readonly string[])[]
  /** Exact accepted stdout values for a policy-pinned version probe. */
  versionOutputs(version: string): string[]
  configure(input: CliModelConfigurationInput): CliModelConfiguration
}
export interface CliModelProfiles {
  get(id: string): CliModelProfile | undefined
  /** The public CLI directory in the authorized scope, without profile or execution access. */
  listCatalog?(): Promise<readonly CodingToolCatalogItem[]>
}
export const CliModelProfilesCapability = createRuntimeCapability<CliModelProfiles>('platform.cli_model_profiles')

/** Additional execution sources can validate lifecycle without making OS depend on Pro entities. */
export const ShellModelExecutionSourceCapability = createRuntimeCapability<{
  assertCurrent(context: import('@xpert-ai/contracts').ExecutionSourceContext, preparing?: boolean): Promise<void>
}>('platform.model_execution.shell_source')
