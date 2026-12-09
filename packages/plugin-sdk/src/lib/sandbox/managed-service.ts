import type { IncomingMessage, ServerResponse } from 'node:http'
import type {
  ISandboxManagedService,
  TSandboxConfigurable,
  TSandboxManagedServiceEnvEntry,
  TSandboxManagedServiceLogs,
  TSandboxManagedServiceStatus,
  TSandboxManagedServiceTransportMode
} from '@xpert-ai/contracts'
import type { MaybePromise } from './protocol'
import type { SandboxPrivateFilesHandle } from './private-files'

/** Authoritative evidence that the original process did not start; observation never authorizes replay. */
export type SandboxProcessOutcome = {
  state: 'not_started'
  reason: /** The transport rejected the request before issuing a launch. */
    | 'startup_rejected'
    /** The environment sealed the original process identity against launch. */
    | 'cancelled'
}

/** Decode the reserved process evidence from a persisted managed-service record. */
export function sandboxProcessOutcome(metadata: ISandboxManagedService['metadata']): SandboxProcessOutcome | undefined {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return undefined
  const value = metadata['processOutcome']
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value['state'] === 'not_started' && (value['reason'] === 'startup_rejected' || value['reason'] === 'cancelled')
    ? { state: value['state'], reason: value['reason'] }
    : undefined
}

export type SandboxManagedServiceStateChange = {
  processOutcome?: SandboxProcessOutcome
  actualPort?: number | null
  exitCode?: number | null
  runtimeRef?: ISandboxManagedService['runtimeRef']
  signal?: string | null
  startedAt?: Date
  status: TSandboxManagedServiceStatus
  stoppedAt?: Date | null
  transportMode?: TSandboxManagedServiceTransportMode | null
}

export type SandboxManagedServiceStartupMode =
  /** A long-lived service whose configured readiness condition must be satisfied. */
  | 'service'
  /** An observable process whose termination is a result, not a readiness failure. */
  | 'process'

export type SandboxManagedServiceStartOptions = {
  /** Defaults to service; process mode excludes port and log readiness conditions. */
  startupMode?: SandboxManagedServiceStartupMode
  privateFiles?: SandboxPrivateFilesHandle
  command: string
  cwd: string
  env?: TSandboxManagedServiceEnvEntry[]
  metadata?: ISandboxManagedService['metadata']
  port?: number | null
  previewPath?: string | null
  readyPattern?: string | null
  serviceId: string
  onStateChange?: (change: SandboxManagedServiceStateChange) => MaybePromise<void>
}

export type SandboxManagedServiceListOptions = {
  /** Process observations must retain the original execution generation. */
  startupMode?: SandboxManagedServiceStartupMode
  services: ISandboxManagedService[]
}

export type SandboxManagedServiceListResult = {
  services: Array<ISandboxManagedService & { processOutcome?: SandboxProcessOutcome }>
}

export type SandboxManagedServiceLogsOptions = {
  service: ISandboxManagedService
  tail?: number
}

export type SandboxManagedServiceStopOptions = {
  /** Process cancellation seals the original identity; ordinary service stop remains restartable. */
  startupMode?: SandboxManagedServiceStartupMode
  service: ISandboxManagedService
  onStateChange?: (change: SandboxManagedServiceStateChange) => MaybePromise<void>
}

export type SandboxManagedServiceRestartOptions = {
  command: string
  cwd: string
  env?: TSandboxManagedServiceEnvEntry[]
  metadata?: ISandboxManagedService['metadata']
  port?: number | null
  previewPath?: string | null
  readyPattern?: string | null
  service: ISandboxManagedService
  onStateChange?: (change: SandboxManagedServiceStateChange) => MaybePromise<void>
}

export type SandboxManagedServiceStartResult = SandboxManagedServiceStateChange

export interface SandboxManagedServiceAdapter {
  getServiceLogs(options: SandboxManagedServiceLogsOptions): MaybePromise<TSandboxManagedServiceLogs>
  /** Inspect existing services only; do not create or recover a runtime during discovery. */
  listServices(options: SandboxManagedServiceListOptions): MaybePromise<SandboxManagedServiceListResult>
  restartService(options: SandboxManagedServiceRestartOptions): MaybePromise<SandboxManagedServiceStartResult>
  startService(options: SandboxManagedServiceStartOptions): MaybePromise<SandboxManagedServiceStartResult>
  stopService(options: SandboxManagedServiceStopOptions): MaybePromise<SandboxManagedServiceStateChange>
}

export type SandboxServiceProxyRequest = {
  path: string
  request: IncomingMessage
  response: ServerResponse<IncomingMessage>
  service: ISandboxManagedService
}

export interface SandboxServiceProxyAdapter {
  proxyServiceRequest(request: SandboxServiceProxyRequest): MaybePromise<void>
}

function isObjectLike(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

export function isSandboxManagedServiceAdapter(value: unknown): value is SandboxManagedServiceAdapter {
  return (
    isObjectLike(value) &&
    typeof Reflect.get(value, 'startService') === 'function' &&
    typeof Reflect.get(value, 'listServices') === 'function' &&
    typeof Reflect.get(value, 'getServiceLogs') === 'function' &&
    typeof Reflect.get(value, 'stopService') === 'function' &&
    typeof Reflect.get(value, 'restartService') === 'function'
  )
}

export function resolveSandboxManagedServiceAdapter(
  sandbox: TSandboxConfigurable | SandboxManagedServiceAdapter | null | undefined | unknown
): SandboxManagedServiceAdapter | null {
  if (!isObjectLike(sandbox)) {
    return null
  }

  const candidate = Reflect.has(sandbox, 'backend') ? Reflect.get(sandbox, 'backend') : sandbox
  return isSandboxManagedServiceAdapter(candidate) ? candidate : null
}

export function isSandboxServiceProxyAdapter(value: unknown): value is SandboxServiceProxyAdapter {
  return isObjectLike(value) && typeof Reflect.get(value, 'proxyServiceRequest') === 'function'
}

export function resolveSandboxServiceProxyAdapter(
  sandbox: TSandboxConfigurable | SandboxServiceProxyAdapter | null | undefined | unknown
): SandboxServiceProxyAdapter | null {
  if (!isObjectLike(sandbox)) {
    return null
  }

  const candidate = Reflect.has(sandbox, 'backend') ? Reflect.get(sandbox, 'backend') : sandbox
  return isSandboxServiceProxyAdapter(candidate) ? candidate : null
}
