import { inject, Injectable } from '@angular/core'
import { NGXLogger } from 'ngx-logger'
import { BehaviorSubject, shareReplay, switchMap } from 'rxjs'
import { normalizeMiddlewareOptions, type TAgentMiddlewareTool } from '@xpert-ai/contracts'
import { API_XPERT_AGENT } from '../constants/app.constants'
import { injectApiBaseUrl } from '../providers'
import { IXpertAgent, JsonSchemaObjectType, TAgentMiddlewareDescriptor, TXpertAgentChatRequest } from '../types'
import { injectFetchEventSource } from './fetch-event-source'
import { XpertWorkspaceBaseCrudService } from './xpert-workspace.service'

@Injectable({ providedIn: 'root' })
export class XpertAgentService extends XpertWorkspaceBaseCrudService<IXpertAgent> {
  readonly #logger = inject(NGXLogger)
  readonly baseUrl = injectApiBaseUrl()
  readonly fetchEventSource = injectFetchEventSource()

  readonly #refresh$ = new BehaviorSubject<void>(null)

  readonly agentMiddlewares$ = this.#refresh$.pipe(
    switchMap(() => this.getAgentMiddlewareStrategies()),
    shareReplay(1)
  )

  /** Includes read-only built-ins carried by capability-generated nodes. Pickers use agentMiddlewares$. */
  readonly agentMiddlewareCatalog$ = this.#refresh$.pipe(
    switchMap(() => this.getAgentMiddlewareStrategies(true)),
    shareReplay(1)
  )

  constructor() {
    super(API_XPERT_AGENT)
  }

  chatAgent(data: TXpertAgentChatRequest) {
    return this.fetchEventSource(
      this.baseUrl + this.apiBaseUrl + `/chat`,
      JSON.stringify({
        ...data
      })
    )
  }

  test(xpertId: string, nodeKey: string, state: any) {
    return this.httpClient.post(this.apiBaseUrl + `/xpert/${xpertId}/test/${nodeKey}`, { state })
  }

  getAgentMiddlewareStrategies(includeBuiltin = false) {
    return this.httpClient.get<TAgentMiddlewareDescriptor[]>(this.apiBaseUrl + `/middlewares`, {
      params: { includeBuiltin }
    })
  }

  getAgentMiddleware(provider: string, options: unknown, xpertId?: string) {
    return this.httpClient.post<{
      stateSchema?: JsonSchemaObjectType
      tools: TAgentMiddlewareTool[]
    }>(this.apiBaseUrl + `/middlewares/${provider}/tools`, {
      xpertId,
      options: normalizeMiddlewareOptions(options)
    })
  }

  /**
   * Refresh cached strategy data (e.g., after plugin install/uninstall)
   */
  refresh() {
    this.#refresh$.next()
  }

  testAgentMiddlewareTool(
    provider: string,
    toolName: string,
    options: unknown,
    parameters: Record<string, any>,
    xpertId?: string
  ) {
    return this.httpClient.post(this.apiBaseUrl + `/middlewares/${provider}/tools/${toolName}/test`, {
      xpertId,
      options: normalizeMiddlewareOptions(options),
      parameters
    })
  }
}

export function injectXpertAgentAPI() {
  return inject(XpertAgentService)
}
