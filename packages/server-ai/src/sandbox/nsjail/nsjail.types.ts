import type {
    ExecuteResponse,
    FileOperationError,
    SandboxManagedServiceStartupMode,
    SandboxProcessOutcome,
    SandboxPrivateFilesHandle
} from '@xpert-ai/plugin-sdk'
import type { TSandboxManagedServiceStatus, TSandboxManagedServiceTransportMode } from '@xpert-ai/contracts'
import type { SandboxStorageAllowance } from '@xpert-ai/server-core'

export const NSJAIL_RUNNER_PROJECT_CONTENT_PROTOCOL_VERSION = 2
export const NSJAIL_RUNNER_APP_DATA_PROTOCOL_VERSION = 3

export type NsjailRunnerConfig = {
    baseUrl: string
    token: string
}

export type NsjailRunnerHealth = {
    available: boolean
    protocolVersion: number | null
    capabilities: {
        projectContentReadOnly: boolean
        appDataProtection: boolean
        storageBudget?: boolean
        atomicWorkspaceFiles?: boolean
        processPrivateFiles?: boolean
        processStartup?: boolean
        processCancellation?: boolean
    }
}

export type NsjailRuntimeCreateRequest = {
    runtimeId: string
    workingDirectory: string
    workspacePath: string
    /** Fixed Project Content paths are over-mounted read-only by the Runner. */
    protectProjectContent?: true
}

export type NsjailExecutionRequest = {
    command: string
    maxOutputBytes: number
    timeoutMs: number
    storageBudget?: SandboxStorageAllowance
}

export type NsjailExecutionResult = ExecuteResponse

export type NsjailFileUpload = {
    contentBase64: string
    path: string
}

export type NsjailFileUploadResult = {
    error: FileOperationError | null
    path: string
}

export type NsjailFileDownloadResult = {
    contentBase64: string | null
    error: FileOperationError | null
    path: string
}

export type NsjailTerminalCreateRequest = {
    cols: number
    rows: number
}

export type NsjailTerminalEvent = {
    exitCode: number | null
    exited: boolean
    output: string
    signal: number | null
}

export type NsjailServiceStartRequest = {
    generation?: string
    startupMode?: SandboxManagedServiceStartupMode
    privateFiles?: SandboxPrivateFilesHandle
    command: string
    cwd: string
    env: Array<{ name: string; value: string }>
    port: number | null
    readyPattern: string | null
    serviceId: string
}

export type NsjailServiceState = {
    generation?: string
    processOutcome?: SandboxProcessOutcome
    actualPort: number | null
    exitCode: number | null
    serviceId: string
    signal: string | null
    startedAt: string | null
    status: TSandboxManagedServiceStatus
    stoppedAt: string | null
    transportMode: TSandboxManagedServiceTransportMode
}

export type NsjailServiceLogs = {
    stderr: string
    stdout: string
}

export type NsjailProxyRequest = {
    bodyBase64: string
    headers: { [name: string]: string }
    method: string
    path: string
}
