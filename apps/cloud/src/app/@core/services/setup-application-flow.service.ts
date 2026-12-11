import { inject, Injectable } from '@angular/core'
import { RequestScopeLevel } from '@xpert-ai/contracts'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { z } from 'zod/v3'
import { Store } from '@cloud/app/@core/state'

const flowSchema = z
  .object({
    pluginName: z.string(),
    appName: z.string(),
    operationId: z.string().uuid(),
    phase: z.enum([
      'installing',
      'activating',
      'waiting_restart',
      'restarting',
      'configuring',
      'initializing',
      'failed'
    ]),
    errorMessage: z.string().optional()
  })
  .strict()
export type SetupApplicationFlow = z.output<typeof flowSchema>

/** Stores continuation intent without credentials, separately for every user and organization. */
@Injectable({ providedIn: 'root' })
export class SetupApplicationFlowService {
  readonly #store = inject(Store)

  scopeKey() {
    const scope = this.#store.activeScope
    const user = this.#store.user
    return user?.id && user.tenantId && scope?.level === RequestScopeLevel.ORGANIZATION
      ? JSON.stringify([user.id, user.tenantId, scope.organizationId])
      : null
  }

  private key(pluginName: string, appName: string) {
    const scope = this.scopeKey()
    return scope ? `xpert:application-setup:${scope}:${JSON.stringify([pluginName, appName])}` : null
  }

  get(pluginName: string, appName: string): SetupApplicationFlow | null {
    const key = this.key(pluginName, appName)
    if (!key) return null
    try {
      const raw = sessionStorage.getItem(key)
      const parsed = flowSchema.safeParse(raw ? JSON.parse(raw) : null)
      return parsed.success && parsed.data.pluginName === pluginName && parsed.data.appName === appName
        ? parsed.data
        : null
    } catch {
      return null
    }
  }

  begin(pluginName: string, appName: string): SetupApplicationFlow {
    const key = this.key(pluginName, appName)
    if (!key) throw new Error('Application setup requires an authenticated organization')
    const existing = this.get(pluginName, appName)
    const flow: SetupApplicationFlow = {
      pluginName,
      appName,
      operationId: existing?.operationId ?? createSecureUuid(),
      phase: 'installing'
    }
    sessionStorage.setItem(key, JSON.stringify(flow))
    return flow
  }

  update(flow: SetupApplicationFlow, phase: SetupApplicationFlow['phase'], errorMessage?: string) {
    const current = this.get(flow.pluginName, flow.appName)
    const key = this.key(flow.pluginName, flow.appName)
    if (key && current?.operationId === flow.operationId)
      sessionStorage.setItem(key, JSON.stringify({ ...current, phase, errorMessage }))
  }

  complete(flow: SetupApplicationFlow) {
    const key = this.key(flow.pluginName, flow.appName)
    if (key && this.get(flow.pluginName, flow.appName)?.operationId === flow.operationId) sessionStorage.removeItem(key)
  }
}
