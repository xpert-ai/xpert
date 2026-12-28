/** Workbench iframe transport. Each frame owns one connection to its parent. */
import type { XpertViewQuery } from '@xpert-ai/contracts'
import { viewContextEventSchema } from '@xpert-ai/contracts/context-event'
import { z } from 'zod/v3'
import { createSecureUuid } from './browser'

const scalar = z.union([z.string(), z.number().finite(), z.boolean(), z.null()])
const initialQuerySchema: z.ZodType<XpertViewQuery, z.ZodTypeDef, unknown> = z
  .object({
    page: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    cursor: z.string().optional(),
    search: z.string().optional(),
    sortBy: z.string().optional(),
    sortDirection: z.enum(['asc', 'desc']).optional(),
    filters: z
      .array(
        z
          .object({
            key: z.string(),
            operator: z
              .enum(['eq', 'neq', 'contains', 'starts_with', 'ends_with', 'in', 'gt', 'gte', 'lt', 'lte'])
              .optional(),
            value: z.union([scalar, z.array(scalar)])
          })
          .strict()
          .transform(({ key, operator, value }) => ({
            // Preserve required output fields when declarations are built without strictNullChecks.
            key,
            value,
            ...(operator === undefined ? {} : { operator })
          }))
      )
      .optional(),
    selectionId: z.string().max(512).optional(),
    parameters: z.record(z.union([scalar, z.array(scalar)])).optional()
  } satisfies { [Key in keyof XpertViewQuery]-?: z.ZodType<XpertViewQuery[Key], z.ZodTypeDef, unknown> })
  .strict()
const channel = 'xpertai.remote_component'
const envelope = z.object({
  channel: z.literal(channel),
  protocolVersion: z.literal(1),
  type: z.string(),
  instanceId: z.string().min(1),
  scopeRevision: z.number().int().nonnegative().optional(),
  event: z.unknown().optional(),
  requestId: z.string().optional(),
  data: z.unknown().optional(),
  result: z.unknown().optional(),
  message: z.string().optional(),
  locale: z.string().optional(),
  manifest: z.object({ key: z.string() }).optional(),
  initialQuery: initialQuerySchema.optional(),
  viewState: z.unknown().optional(),
  debug: z.object({ enabled: z.boolean(), production: z.boolean().optional() }).optional(),
  theme: z
    .object({
      mode: z.string().optional(),
      density: z.enum(['default', 'compact']).optional(),
      tokens: z.record(z.union([z.string(), z.number()])).optional()
    })
    .optional()
})

/** Presentation and initial query context shared by remote views, independent of business workflows. */
export interface RemoteComponentInit {
  /** Language tag governing user-facing localization. */
  locale: string
  /** Canonical host View key used when navigating back to this view. */
  viewKey?: string
  /** Query defaults for a new view context; appearance changes must preserve view-owned query state. */
  initialQuery?: XpertViewQuery
  /** Host-persisted presentation state, requiring validation by the receiving View. */
  viewState?: unknown
  /** Host-provided diagnostic settings; these do not grant additional capabilities. */
  debug?: { enabled: boolean; production?: boolean }
  /** Presentation preferences independent of query state and access authority. */
  theme?: {
    /** Theme mode identifier interpreted by the presentation layer. */
    mode?: string
    /** Spacing preference that preserves content and interaction semantics. */
    density?: /** Baseline spacing defined by the theme. */
      | 'default'
      /** Reduced spacing within the same theme. */
      | 'compact'
    /** Named presentation values; domain configuration and credentials are outside this boundary. */
    tokens?: Record<string, string | number>
  }
}

/** Transport identity and context generation; neither grants access to domain resources. */
type Scope = {
  /** Identity of one remote view instance. */
  instanceId: string
  /** Generation of the context associated with this instance. */
  revision?: number
}
let scope: Scope | undefined
let disconnect: (() => void) | undefined
const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number }>()

function invalidate(message: string) {
  for (const call of pending.values()) {
    window.clearTimeout(call.timer)
    call.reject(new Error(message))
  }
  pending.clear()
}

/** Subscribe before rendering. The returned cleanup releases the listener and all outstanding requests. */
export function connect(init: (context: RemoteComponentInit, changed: boolean) => void, contextChanged: () => void) {
  disconnect?.()
  let initializedScope: Scope | undefined
  let lastQuery: string | undefined
  const receive = (event: MessageEvent<unknown>) => {
    if (event.source !== window.parent) return
    const parsed = envelope.safeParse(event.data)
    if (!parsed.success) return
    const message = parsed.data
    if (message.type === 'init') {
      if (scope?.instanceId === message.instanceId && (message.scopeRevision ?? -1) < (scope.revision ?? -1)) return
      const scopeChanged = scope?.instanceId !== message.instanceId || scope?.revision !== message.scopeRevision
      if (scopeChanged) {
        invalidate('View context changed')
        scope = { instanceId: message.instanceId, revision: message.scopeRevision }
      }
      // Host context events advance scope before the next init; appearance updates retain that scope.
      const changed = initializedScope !== scope
      const queryKey = JSON.stringify(message.initialQuery)
      const queryChanged = message.initialQuery !== undefined && queryKey !== lastQuery
      if (changed || message.initialQuery !== undefined) lastQuery = queryKey
      initializedScope = scope
      init(
        {
          locale: message.locale ?? 'en-US',
          theme: message.theme,
          ...(message.manifest ? { viewKey: message.manifest.key } : {}),
          ...((changed || queryChanged) && message.initialQuery ? { initialQuery: message.initialQuery } : {}),
          ...(changed && message.viewState !== undefined ? { viewState: message.viewState } : {}),
          ...(message.debug ? { debug: { enabled: message.debug.enabled, production: message.debug.production } } : {})
        },
        changed
      )
      return
    }
    if (!scope || message.instanceId !== scope.instanceId) return
    if (message.type === 'hostEvent') {
      const context = viewContextEventSchema.safeParse(message.event)
      if (context.success && context.data.data.revision > (scope.revision ?? -1)) {
        invalidate('View context changed')
        scope = { instanceId: scope.instanceId, revision: context.data.data.revision }
        contextChanged()
        // The host retains this document and waits for ready before sending the new init.
        window.parent.postMessage({ channel, protocolVersion: 1, type: 'ready' }, '*')
      }
      return
    }
    if (!message.requestId || (message.scopeRevision !== undefined && message.scopeRevision !== scope.revision)) return
    const call = pending.get(message.requestId)
    if (!call) return
    pending.delete(message.requestId)
    window.clearTimeout(call.timer)
    if (message.type === 'error') call.reject(new Error(message.message ?? 'Request failed'))
    else call.resolve('data' in message ? message.data : message.result)
  }
  window.addEventListener('message', receive)
  window.parent.postMessage({ channel, protocolVersion: 1, type: 'ready' }, '*')
  const close = () => {
    if (disconnect !== close) return
    disconnect = undefined
    window.removeEventListener('message', receive)
    scope = undefined
    invalidate('View closed')
  }
  disconnect = close
  return close
}

export function request(type: string, body: object = {}): Promise<unknown> {
  if (!scope) return Promise.reject(new Error('View is not connected'))
  const { instanceId, revision } = scope
  const requestId = createSecureUuid()
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(requestId)
      reject(new Error('Request timed out'))
    }, 30000)
    pending.set(requestId, { resolve, reject, timer })
    try {
      window.parent.postMessage(
        { ...body, channel, protocolVersion: 1, instanceId, scopeRevision: revision, type, requestId },
        '*'
      )
    } catch (error) {
      window.clearTimeout(timer)
      pending.delete(requestId)
      reject(error)
    }
  })
}

/** Report the remote document height so hosts can let the view size itself. */
export function resize(height: number, viewportBound = false): void {
  if (!scope || !Number.isFinite(height)) return
  window.parent.postMessage(
    {
      channel,
      protocolVersion: 1,
      instanceId: scope.instanceId,
      scopeRevision: scope.revision,
      type: 'resize',
      height: Math.max(0, Math.ceil(height)),
      viewportBound
    },
    '*'
  )
}

/** Bind a request before asynchronous preparation, so a context switch cannot redirect it. */
export function scopedRequest(): typeof request {
  const captured = scope
  return (type, body) =>
    captured && captured === scope ? request(type, body) : Promise.reject(new Error('View context changed'))
}

/** Save bounded presentation state in the host-owned View state store. */
export function saveViewState(state: object): void {
  if (!scope) return
  window.parent.postMessage(
    {
      channel,
      protocolVersion: 1,
      type: 'saveViewState',
      instanceId: scope.instanceId,
      scopeRevision: scope.revision,
      state
    },
    '*'
  )
}
