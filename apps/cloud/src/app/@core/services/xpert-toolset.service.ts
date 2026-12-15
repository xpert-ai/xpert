import { inject, Injectable, Signal } from '@angular/core'
import { NGXLogger } from 'ngx-logger'
import { derivedAsync } from 'ngxtension/derived-async'
import { BehaviorSubject, catchError, map, of, shareReplay, startWith, switchMap } from 'rxjs'
import { API_XPERT_TOOLSET } from '../constants/app.constants'
import {
  ApiProviderSchemaType,
  ApiToolBundle,
  getErrorMessage,
  IBuiltinTool,
  IToolProvider,
  IToolTag,
  IXpertTool,
  TMCPServer,
  IXpertToolset,
  IMcpCapabilityCatalog,
  IMcpConsumerServerCapabilities,
  OrderTypeEnum,
  ToolProviderCredentials,
  TToolCredentials,
  TXpertToolEntity
} from '../types'
import { XpertWorkspaceBaseCrudService } from './xpert-workspace.service'
import { injectFetchEventSource } from './fetch-event-source'
import { injectApiBaseUrl } from '../providers'
import { API_PREFIX } from '../state'

export type McpServiceSummary = IXpertToolset & { explicitTools?: string[] }
export type McpToolVersion = { upgradedAt?: string; unavailable: string[]; explicit: string[] }
export type McpToolChanges = McpToolVersion & {
  changes: Array<{
    name: string
    kind: 'added' | 'changed' | 'missing'
    before?: object
    after?: object
    description?: string
    readOnly?: boolean
    affected: Array<{ id: string; title: string; published: string[]; draft: string[] }>
  }>
}

export type McpPreviewInput = { name: string; server: TMCPServer; draftId?: string }
export type McpPreview = { server: IMcpConsumerServerCapabilities; tools: IXpertTool[] }

@Injectable({ providedIn: 'root' })
export class XpertToolsetService extends XpertWorkspaceBaseCrudService<IXpertToolset> {
  readonly #logger = inject(NGXLogger)
  readonly baseUrl = injectApiBaseUrl()
  readonly fetchEventSource = injectFetchEventSource()

  readonly #refresh$ = new BehaviorSubject<void>(null)

  readonly builtinToolProviders$ = this.#refresh$.pipe(
    switchMap(() => this.getProviders()),
    shareReplay(1)
  )

  constructor() {
    super(API_XPERT_TOOLSET)
  }

  /**
   * Refresh cached provider data (e.g., after plugin install/uninstall)
   */
  refresh() {
    this.#refresh$.next()
  }

  parserOpenAPISchema(schema: string) {
    return this.httpClient.post<{
      schema_type: ApiProviderSchemaType
      parameters_schema: ApiToolBundle[]
      credentials_schema: ToolProviderCredentials
      warning: any
    }>(this.apiBaseUrl + `/provider/openapi/schema`, {
      schema
    })
  }

  testOpenAPI(tool: IXpertTool) {
    return this.httpClient.post(this.apiBaseUrl + '/provider/openapi/test', {
      ...tool
    })
  }

  getAllTags() {
    return this.httpClient.get<IToolTag[]>(this.apiBaseUrl + `/tags`)
  }

  getProviders() {
    return this.httpClient.get<IToolProvider[]>(this.apiBaseUrl + `/providers`)
  }

  getProvider(name: string) {
    return this.httpClient.get<IToolProvider>(this.apiBaseUrl + `/provider/` + name)
  }

  getBuiltinTools(provider: string) {
    return this.httpClient.get<IBuiltinTool[]>(this.apiBaseUrl + `/builtin-provider/${provider}/tools`)
  }

  getBuiltinCredentialsSchema(provider: string) {
    return this.httpClient.get<ToolProviderCredentials[]>(
      this.apiBaseUrl + `/builtin-provider/${provider}/credentials-schema`
    )
  }

  createBuiltinToolsetInstance(provider: string, entity: Partial<IXpertToolset>) {
    return this.httpClient.post<IXpertToolset>(this.apiBaseUrl + `/builtin-provider/${provider}/instance`, entity)
  }

  getBuiltinToolInstances(workspaceId: string, provider: string) {
    return this.getAllByWorkspace(workspaceId, { where: { type: provider }, order: { updatedAt: OrderTypeEnum.DESC } })
  }

  getOpenAPIRemoteSchema(url: string, credentials: Record<string, string>) {
    return this.httpClient.post<{ schema: string; tools: TXpertToolEntity[] }>(
      this.apiBaseUrl + `/provider/openapi/remote`,
      {
        url,
        credentials
      }
    )
  }

  getODataRemoteMetadata(url: string, credentials: Record<string, string>) {
    return this.httpClient.post<{ schema: string; tools: TXpertToolEntity[] }>(
      this.apiBaseUrl + `/provider/odata/remote`,
      {
        url,
        credentials
      }
    )
  }

  parserODataSchema(schema: string) {
    return this.httpClient.post<{
      tools: TXpertToolEntity[]
    }>(this.apiBaseUrl + `/provider/odata/schema`, {
      schema
    })
  }

  getMCPToolsBySchema(toolset: Partial<IXpertToolset>) {
    return this.fetchEventSource(
      {
        url: this.baseUrl + this.apiBaseUrl + `/provider/mcp/tools`,
        method: 'POST'
      },
      JSON.stringify(toolset)
    )
  }

  myMcpAuthorizations() {
    return this.httpClient.get<(IXpertToolset & { workspaceName: string })[]>(
      this.apiBaseUrl + '/mcp-consumer/setup/mine'
    )
  }

  listMcpServices(workspaceId: string) {
    return this.httpClient.get<McpServiceSummary[]>(
      this.apiBaseUrl + `/mcp-consumer/setup/${encodeURIComponent(workspaceId)}/services`
    )
  }
  private mcpToolUrl(item: IXpertToolset) {
    return this.apiBaseUrl + `/mcp-consumer/${encodeURIComponent(item.workspaceId)}/${encodeURIComponent(item.id)}`
  }

  mcpToolVersion(item: IXpertToolset) {
    return this.httpClient.get<McpToolVersion>(this.mcpToolUrl(item) + '/tools/version')
  }

  checkMcpTools(item: IXpertToolset) {
    return this.httpClient.post<McpToolChanges>(this.mcpToolUrl(item) + '/tools/check', {})
  }

  upgradeMcpTools(item: IXpertToolset) {
    return this.httpClient.post<McpToolVersion>(this.mcpToolUrl(item) + '/tools/upgrade', {})
  }

  watchMcp(item: IXpertToolset) {
    return this.httpClient.post<{ supported: boolean; changed: boolean }>(this.mcpToolUrl(item) + '/watch', {})
  }

  previewMcp(workspaceId: string, input: McpPreviewInput) {
    return this.httpClient.post<McpPreview>(
      this.apiBaseUrl + `/mcp-consumer/setup/${encodeURIComponent(workspaceId)}/preview`,
      input
    )
  }
  commitMcp(
    workspaceId: string,
    input: McpPreviewInput & { enabled: string[]; description?: string; avatar?: { url: string } }
  ) {
    return this.httpClient.post<{ id: string }>(
      this.apiBaseUrl + `/mcp-consumer/setup/${encodeURIComponent(workspaceId)}/commit`,
      input
    )
  }

  discoverMcpCapabilities(workspaceId: string, toolsetId: string) {
    return this.httpClient.get<IMcpConsumerServerCapabilities[]>(
      this.apiBaseUrl + `/mcp-consumer/${encodeURIComponent(workspaceId)}/${encodeURIComponent(toolsetId)}/capabilities`
    )
  }

  importMcpCapabilities(toolsetId: string) {
    return this.httpClient.post<IMcpCapabilityCatalog[]>(
      `${API_PREFIX}/mcp-capability-catalog/toolsets/${encodeURIComponent(toolsetId)}/discover`,
      {}
    )
  }

  getToolsetTools(id: string) {
    return this.httpClient.get<IXpertTool[]>(this.apiBaseUrl + `/${id}/tools`)
  }

  getCredentials(id: string) {
    return this.httpClient.get<TToolCredentials>(this.apiBaseUrl + `/${id}/credentials`)
  }
}

export function derivedToolProvider(providerName: Signal<string>) {
  const toolsetService = inject(XpertToolsetService)

  return derivedAsync<{ error?: string; loading: boolean; provider: IToolProvider }>(() =>
    providerName()
      ? toolsetService.getProvider(providerName()).pipe(
          map((provider) => ({ provider, loading: false })),
          catchError((err) => {
            return of({
              error: getErrorMessage(err),
              loading: false,
              provider: null
            })
          }),
          startWith({
            loading: true,
            provider: null
          })
        )
      : of(null)
  )
}
