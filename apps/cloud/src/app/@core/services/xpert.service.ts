import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { SKIP_AUTH_REFRESH } from '../auth/http-context'
import type { AssistantSharingState, AssistantSharingUser, AssistantSharingGroup } from '@xpert-ai/contracts'
import { computed, inject, Injectable } from '@angular/core'
import {
  injectXpertPreferences,
  LanguagesEnum,
  PaginationParams,
  timeRangeToParams,
  toHttpParams,
  TSandboxProviderMeta,
  TWorkflowTriggerMeta
} from '@cloud/app/@core/state'
import { toParams } from '@xpert-ai/headless-ui'
import { HttpContext, HttpErrorResponse, HttpParams } from '@angular/common/http'
import { derivedFrom } from 'ngxtension/derived-from'
import { NGXLogger } from 'ngx-logger'
import { BehaviorSubject, catchError, map, Observable, pipe, tap, throwError } from 'rxjs'
import { API_XPERT_ROLE } from '../constants/app.constants'
import { injectApiBaseUrl, injectLanguage } from '../providers'
import {
  IChatConversation,
  IChatMessageFeedback,
  ICopilotUsageOverview,
  IIntegration,
  ITagXpertUsage,
  TFile,
  TFileDirectory,
  IUserGroup,
  IXpert,
  IXpertAgentExecution,
  IXpertPrincipalReference,
  OrderTypeEnum,
  TChatApi,
  TChatApp,
  TEnterpriseH5IdentityGrant,
  TEnterpriseH5Platform,
  TChatConversationLog,
  TChatOptions,
  TChatRequest,
  TXpertExportedTemplate,
  TXpertCommandProfile,
  TXpertPublishMarketplaceInput,
  TXpertTemplateSyncResult,
  TWorkflowVarGroup,
  TXpertTeamDraft,
  XpertTypeEnum,
  XpertWorkspaceDataScope
} from '../types'
import { injectFetchEventSource } from './fetch-event-source'
import { appendOrganizationIdQueryParam, createOptionalQueryParams } from './query-params'
import { XpertWorkspaceBaseCrudService } from './xpert-workspace.service'
import { XpertPublicationService } from './xpert-publication.service'
import type { IAiAssistantRuntimeCapabilities } from './ai-assistant.service'
import type { AssistantCapabilityConfiguration, AssistantCapabilityDraftInput } from '@xpert-ai/contracts'

export type TXpertVariablesOptions = {
  environmentId: string
  xpertId: string
  workflowKey?: string
  agentKey?: string
  type?: 'input' | 'output'
  isDraft?: boolean
  connections: string[]
  inputs?: string[]
  revision?: number
}

export type TXpertUserGroupAuthorizations = {
  items: IXpert[]
  selectedXpertIds: string[]
}

type StatisticsFilters = {
  model?: string | null
  userId?: string | null
}

export type TPublicChatkitSession = {
  client_secret: string
  expires_at: string | Date
  expires_after: number
  xpertId: string
  assistantId: string
  organizationId?: string | null
}

/** Indicates that the verified enterprise identity must be linked to an Xpert account. */
export type TEnterpriseH5AccountBindingRequired = {
  status: 'account_binding_required'
  accountBindingProvider: string
}

/** Result of exchanging an enterprise H5 identity for a ChatKit session. */
export type TEnterpriseH5ChatkitSession = TPublicChatkitSession | TEnterpriseH5AccountBindingRequired

/** SSO provider metadata displayed when enterprise account binding is required. */
export type TSSOProviderDescriptor = {
  provider: string
  displayName: string
  icon: string
  order: number
  startUrl: string
}

/** Public bootstrap data used to initialize an enterprise H5 ChatKit client. */
export type TEnterpriseH5ChatAppBootstrap = {
  xpert: IXpert
  platform: TEnterpriseH5Platform
  clientConfig: Record<string, unknown>
}

type TXpertGetMyAllRequestOptions = {
  includeOrganizationWorkspacesInTenantScope?: boolean
}

export type TSandboxProvider = {
  type: string
  meta: TSandboxProviderMeta
}

@Injectable({ providedIn: 'root' })
export class XpertAPIService extends XpertWorkspaceBaseCrudService<IXpert> {
  private readonly publications = inject(XpertPublicationService)
  readonly #logger = inject(NGXLogger)
  readonly baseUrl = injectApiBaseUrl()
  readonly fetchEventSource = injectFetchEventSource()

  readonly #refresh = new BehaviorSubject<void>(null)

  constructor() {
    super(API_XPERT_ROLE)
    this.publications.changes$.pipe(takeUntilDestroyed()).subscribe(() => this.refresh())
  }

  getTagUsage(tagId: string, skip = 0) {
    return this.httpClient.get<{ items: ITagXpertUsage[]; total: number }>(`${this.apiBaseUrl}/tag-usage/${tagId}`, {
      params: { skip }
    })
  }

  create(entity: Partial<IXpert>) {
    return this.httpClient.post<IXpert>(this.apiBaseUrl, entity).pipe(tap(() => this.refresh()))
  }

  update(id: string, entity: Partial<IXpert>) {
    return this.httpClient.put<IXpert>(this.apiBaseUrl + `/${id}`, entity).pipe(tap(() => this.refresh()))
  }

  delete(id: string) {
    return this.httpClient.delete(this.apiBaseUrl + `/${id}`).pipe(tap(() => this.refresh()))
  }

  restoreArchived(id: string) {
    return this.httpClient
      .post<{ restored: true }>(`${this.apiBaseUrl}/${encodeURIComponent(id)}/restore-archived`, {})
      .pipe(tap(() => this.refresh()))
  }

  override getMyAll(options?: PaginationParams<IXpert>, requestOptions?: TXpertGetMyAllRequestOptions) {
    let params = toHttpParams(options)
    if (requestOptions?.includeOrganizationWorkspacesInTenantScope) {
      params = params.append('includeOrganizationWorkspacesInTenantScope', 'true')
    }

    return this.httpClient.get<{ items: IXpert[]; total: number }>(this.apiBaseUrl + '/my', { params })
  }

  refresh() {
    this.#refresh.next()
  }

  onRefresh() {
    return this.#refresh.asObservable()
  }

  getBySlug(slug: string) {
    return this.httpClient.get<IXpert>(this.apiBaseUrl + `/slug/${slug}`)
  }

  getTeam(id: string, options?: PaginationParams<IXpert>) {
    return this.httpClient.get<IXpert>(this.apiBaseUrl + `/${id}/team`, { params: toHttpParams(options) })
  }

  getVersions(id: string) {
    return this.httpClient.get<
      { id: string; version: string; latest: boolean; publishAt: Date; releaseNotes: string }[]
    >(this.apiBaseUrl + `/${id}/version`)
  }

  setAsLatest(id: string) {
    return this.httpClient.post(this.apiBaseUrl + `/${id}/latest`, {})
  }

  listMcpBindingTargets(workspaceId: string, toolsetId: string) {
    return this.httpClient.get<
      Array<Pick<IXpert, 'id' | 'name' | 'title'> & { linked: boolean; enabled?: string[]; locked?: boolean }>
    >(
      this.apiBaseUrl + `/by-workspace/${encodeURIComponent(workspaceId)}/mcp-bindings/${encodeURIComponent(toolsetId)}`
    )
  }

  bindMcp(id: string, workspaceId: string, toolsetId: string, enabled: string[]) {
    return this.httpClient.post<{ id: string }>(this.apiBaseUrl + `/${id}/draft/mcp`, {
      workspaceId,
      toolsetId,
      enabled
    })
  }

  composeMcp(id: string, workspaceId: string, toolsetId: string, enabled: string[] | null) {
    return this.httpClient.post<{
      agentKey: string
      key: string
      enabled: string[] | null
      node?: TXpertTeamDraft['nodes'][number]
      edge?: TXpertTeamDraft['connections'][number]
    }>(this.apiBaseUrl + `/${id}/draft/mcp/preview`, { workspaceId, toolsetId, enabled })
  }

  unbindMcp(id: string, workspaceId: string, toolsetId: string) {
    return this.httpClient.delete<{ id: string }>(this.apiBaseUrl + `/${id}/draft/mcp/${workspaceId}/${toolsetId}`)
  }

  saveDraft(id: string, draft: TXpertTeamDraft) {
    return this.httpClient.post<TXpertTeamDraft>(this.apiBaseUrl + `/${id}/draft`, draft)
  }

  getCommandProfile(id: string) {
    return this.httpClient.get<{
      profile: TXpertCommandProfile
      runtime: {
        hasProfile: boolean
        xpertCommands: unknown[]
        workspaceCommands: unknown[]
        preferredSkillEntries?: unknown[]
        skillEntries: unknown[]
      }
    }>(this.apiBaseUrl + `/${id}/commands`)
  }

  getRuntimeCapabilities(id: string, options?: { isDraft?: boolean }) {
    const params = options?.isDraft == null ? undefined : new HttpParams().set('isDraft', String(options.isDraft))

    return this.httpClient.get<IAiAssistantRuntimeCapabilities>(this.apiBaseUrl + `/${id}/runtime-capabilities`, {
      params
    })
  }

  getAssistantCapabilities(id: string, selected?: string[]) {
    return this.httpClient.get<AssistantCapabilityConfiguration>(
      `${this.apiBaseUrl}/${id}/configuration/capabilities`,
      {
        params: selected === undefined ? {} : { capabilities: selected.join(',') }
      }
    )
  }

  previewAssistantCapabilities(id: string, input: AssistantCapabilityDraftInput) {
    return this.httpClient.post<TXpertTeamDraft>(`${this.apiBaseUrl}/${id}/configuration/capabilities/preview`, input)
  }

  getWorkspaceFiles(id: string, path = '') {
    return this.httpClient.get<TFileDirectory[]>(this.apiBaseUrl + `/${id}/workspace/files`, {
      params: createOptionalQueryParams({ path })
    })
  }

  getWorkspaceFile(id: string, path: string) {
    return this.httpClient.get<TFile>(this.apiBaseUrl + `/${id}/workspace/file`, {
      params: createOptionalQueryParams({ path })
    })
  }

  downloadWorkspaceFile(id: string, path: string) {
    return this.httpClient.get(this.apiBaseUrl + `/${id}/workspace/file/download`, {
      params: createOptionalQueryParams({ path }),
      responseType: 'blob'
    })
  }

  saveWorkspaceFile(id: string, path: string, content: string) {
    return this.httpClient.put<TFile>(this.apiBaseUrl + `/${id}/workspace/file`, { path, content })
  }

  saveWorkspaceBinaryFile(id: string, path: string, file: Blob) {
    const formData = new FormData()
    formData.append('file', file, path.split('/').pop() || 'workspace-file')
    formData.append('path', path)
    return this.httpClient.post<TFile>(this.apiBaseUrl + `/${id}/workspace/file/save-binary`, formData)
  }

  uploadWorkspaceFileToFolder(id: string, file: File, path = '') {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('path', path)
    return this.httpClient.post<TFile>(this.apiBaseUrl + `/${id}/workspace/file/upload`, formData)
  }

  deleteWorkspaceFile(id: string, path: string) {
    return this.httpClient.delete<void>(this.apiBaseUrl + `/${id}/workspace/file`, {
      params: createOptionalQueryParams({ path })
    })
  }

  updateCommandProfile(id: string, profile: TXpertCommandProfile) {
    return this.httpClient.put<TXpertTeamDraft>(this.apiBaseUrl + `/${id}/commands`, profile)
  }

  upadteDraft(id: string, draft: TXpertTeamDraft) {
    return this.httpClient.put<TXpertTeamDraft>(this.apiBaseUrl + `/${id}/draft`, draft)
  }

  publish(
    id: string,
    newVersion: boolean,
    body: {
      environmentId?: string | null
      releaseNotes: string
      businessAreaId?: string | null
      marketplace?: TXpertPublishMarketplaceInput
    }
  ) {
    const organizationId = this.store.organizationId ?? null
    return this.httpClient
      .post<IXpert>(this.apiBaseUrl + `/${id}/publish`, body, {
        params: new HttpParams().append('newVersion', newVersion)
      })
      .pipe(
        tap(() => {
          this.publications.changes$.next({ assistantId: id, organizationId })
        })
      )
  }

  /**
   * @deprecated use workflow trigger instead
   */
  publishIntegration(id: string, integration: Partial<IIntegration>) {
    return this.httpClient.post<IIntegration>(this.apiBaseUrl + `/${id}/publish/integration`, integration)
  }
  /**
   * @deprecated use workflow trigger instead
   */
  removeIntegration(xpertId: string, id: string) {
    return this.httpClient.delete(this.apiBaseUrl + `/${xpertId}/publish/integration/${id}`)
  }

  validateName(name: string) {
    return this.httpClient.get<boolean>(this.apiBaseUrl + `/validate`, {
      params: toParams({ name })
    })
  }

  getDiagram(id: string, agentKey?: string) {
    let params = toParams({ isDraft: true })
    if (agentKey) {
      params = params.append('agentKey', agentKey)
    }
    return this.httpClient
      .get(this.apiBaseUrl + `/${id}/diagram`, {
        params,
        responseType: 'blob'
      })
      .pipe(catchError((error: HttpErrorResponse) => handleError(error)))
  }

  getExecutions(id: string, options?: PaginationParams<IXpertAgentExecution>) {
    return this.httpClient.get<{ items: IXpertAgentExecution[] }>(this.apiBaseUrl + `/${id}/executions`, {
      params: toHttpParams(options)
    })
  }

  chat(id: string, request: TChatRequest, options: { messageId?: string; isDraft: boolean }) {
    return this.fetchEventSource(this.baseUrl + this.apiBaseUrl + `/${id}/chat`, JSON.stringify({ request, options }))
  }

  getSharing(id: string) {
    return this.httpClient.get<AssistantSharingState>(`${this.apiBaseUrl}/${id}/sharing`)
  }
  getShareCandidates(id: string, search = '', skip = 0) {
    return this.httpClient.get<{ items: AssistantSharingUser[]; total: number }>(
      `${this.apiBaseUrl}/${id}/sharing/users`,
      { params: { search, skip } }
    )
  }
  getShareGroupCandidates(id: string, search = '', skip = 0) {
    return this.httpClient.get<{ items: AssistantSharingGroup[]; total: number }>(
      `${this.apiBaseUrl}/${id}/sharing/groups`,
      { params: { search, skip } }
    )
  }
  shareUsers(id: string, userIds: string[]) {
    return this.httpClient.post<AssistantSharingState>(`${this.apiBaseUrl}/${id}/sharing/users`, { userIds })
  }
  revokeShare(id: string, userId: string) {
    return this.httpClient.delete<AssistantSharingState>(`${this.apiBaseUrl}/${id}/sharing/users/${userId}`)
  }
  saveShareGroups(id: string, groupIds: string[], revision: string) {
    return this.httpClient.put<AssistantSharingState>(`${this.apiBaseUrl}/${id}/sharing/groups`, { groupIds, revision })
  }

  getXpertUserGroups(id: string, organizationId?: string) {
    return this.httpClient.get<IUserGroup[]>(this.apiBaseUrl + `/${id}/user-groups`, {
      params: appendOrganizationIdQueryParam(null, organizationId)
    })
  }

  updateXpertUserGroups(id: string, userGroupIds: string[], organizationId?: string) {
    return this.httpClient.put<IUserGroup[]>(this.apiBaseUrl + `/${id}/user-groups`, userGroupIds, {
      params: appendOrganizationIdQueryParam(null, organizationId)
    })
  }

  getUserGroupAuthorizations(groupId?: string, organizationId?: string) {
    return this.httpClient.get<TXpertUserGroupAuthorizations>(this.apiBaseUrl + '/user-groups/authorizations', {
      params: createOptionalQueryParams({ groupId, organizationId })
    })
  }

  updateUserGroupAuthorizations(groupId: string, xpertIds: string[], organizationId?: string) {
    return this.httpClient.put<TXpertUserGroupAuthorizations>(
      this.apiBaseUrl + `/user-groups/${groupId}/authorizations`,
      xpertIds,
      {
        params: createOptionalQueryParams({ organizationId })
      }
    )
  }

  getMyCopilots(relations?: string[]) {
    return this.getMyAll({
      relations,
      where: { latest: true, type: XpertTypeEnum.Copilot },
      order: { updatedAt: OrderTypeEnum.DESC }
    })
  }

  exportDSL(id: string, params: { isDraft: boolean }) {
    return this.httpClient.get<{ data: string }>(this.apiBaseUrl + `/${id}/export`, { params })
  }

  exportDSLAsTemplate(id: string, params: { isDraft: boolean }) {
    return this.httpClient
      .post<TXpertExportedTemplate>(this.apiBaseUrl + `/${id}/export/template`, {}, { params })
      .pipe(tap(() => this.refresh()))
  }

  deleteExportedTemplate(id: string) {
    return this.httpClient.delete<void>(this.apiBaseUrl + `/${id}/export/template`).pipe(tap(() => this.refresh()))
  }

  importDSL(
    dslObject: Record<string, any>,
    options?: { templateId?: string; workspaceDataScope?: XpertWorkspaceDataScope }
  ) {
    const templateId = options?.templateId?.trim()
    const workspaceDataScope = options?.workspaceDataScope ?? 'shared'
    return this.httpClient.post<IXpert>(this.apiBaseUrl + `/import`, dslObject, {
      params: createOptionalQueryParams({ templateId, workspaceDataScope })
    })
  }

  syncFromTemplate(id: string) {
    return this.httpClient.post<TXpertTemplateSyncResult>(this.apiBaseUrl + `/${id}/sync-template`, {})
  }

  duplicate(id: string, options: { basic: Partial<IXpert>; isDraft: boolean }) {
    return this.httpClient.post<IXpert>(this.apiBaseUrl + `/${id}/duplicate`, options)
  }

  /**
   * Get avaiable variables for agent or global variables
   */
  getVariables(
    id: string,
    type: 'input' | 'output',
    options: { agentKey?: string; environmentId?: string; isDraft?: boolean; inputs?: string[] }
  ) {
    const { agentKey, environmentId, isDraft, inputs } = options
    let params = new HttpParams()
    if (environmentId) {
      params = params.append('environment', environmentId)
    }
    if (type) {
      params = params.append('type', type)
    }
    if (isDraft != null) {
      params = params.append('isDraft', isDraft)
    }
    if (inputs?.length) {
      params = params.append('inputs', inputs.join(','))
    }
    return agentKey
      ? this.httpClient.get<TWorkflowVarGroup[]>(this.apiBaseUrl + `/${id}/agent/${agentKey}/variables`, { params })
      : this.httpClient.get<TWorkflowVarGroup[]>(this.apiBaseUrl + `/${id}/variables`, { params })
  }

  /**
   * Get avaiable variables for workflow node
   */
  getWorkflowVariables(
    id: string,
    nodeKey: string,
    type: 'input' | 'output',
    environmentId?: string,
    inputs?: string[]
  ) {
    let params = new HttpParams()
    if (environmentId) {
      params = params.append('environment', environmentId)
    }
    if (inputs?.length) {
      params = params.append('inputs', inputs.join(','))
    }
    if (type) {
      params = params.append('type', type)
    }
    return this.httpClient.get<TWorkflowVarGroup[]>(this.apiBaseUrl + `/${id}/workflow/${nodeKey}/variables`, {
      params
    })
  }

  getNodeVariables(options: TXpertVariablesOptions) {
    if (options.workflowKey) {
      return this.getWorkflowVariables(
        options.xpertId,
        options.workflowKey,
        options.type,
        options.environmentId,
        options.inputs
      )
    } else {
      return this.getVariables(options.xpertId, options.type, {
        agentKey: options.agentKey,
        environmentId: options.environmentId,
        isDraft: options.isDraft,
        inputs: options.inputs
      })
    }
  }

  getChatApp(slug: string, projectId?: string) {
    const projectPath = projectId ? `/p/${encodeURIComponent(projectId)}` : ''
    return this.httpClient.get<IXpert & { publicProject?: { id: string; name: string } }>(
      this.apiBaseUrl + `/${encodeURIComponent(slug)}/app${projectPath}`,
      {
        withCredentials: true,
        context: new HttpContext().set(SKIP_AUTH_REFRESH, true)
      }
    )
  }

  createPublicWorkbenchSession(identifier: string, projectId: string) {
    return this.httpClient.post<TPublicChatkitSession & { publicProjectId: string; readOnly: true }>(
      this.apiBaseUrl + `/${encodeURIComponent(identifier)}/chatkit-session/p/${encodeURIComponent(projectId)}`,
      {},
      { withCredentials: true, context: new HttpContext().set(SKIP_AUTH_REFRESH, true) }
    )
  }

  createPublicChatkitSession(identifier: string, currentClientSecret?: string | null) {
    return this.httpClient.post<TPublicChatkitSession>(
      this.apiBaseUrl + `/${encodeURIComponent(identifier)}/chatkit-session`,
      { currentClientSecret },
      { withCredentials: true }
    )
  }

  getEnterpriseH5Bootstrap(identifier: string, platform: TEnterpriseH5Platform) {
    return this.httpClient.get<TEnterpriseH5ChatAppBootstrap>(
      this.apiBaseUrl + `/${encodeURIComponent(identifier)}/enterprise-h5/${encodeURIComponent(platform)}/bootstrap`
    )
  }

  createEnterpriseH5Session(identifier: string, platform: TEnterpriseH5Platform, grant: TEnterpriseH5IdentityGrant) {
    return this.httpClient.post<TEnterpriseH5ChatkitSession>(
      this.apiBaseUrl + `/${encodeURIComponent(identifier)}/enterprise-h5/${encodeURIComponent(platform)}/session`,
      { grant }
    )
  }

  getSsoProviders() {
    return this.httpClient.get<{ fallbackApplied: boolean; providers: TSSOProviderDescriptor[] }>(
      '/api/auth/sso/providers'
    )
  }

  updateChatApi(id: string, api: Partial<TChatApi>) {
    return this.httpClient.put<void>(this.apiBaseUrl + `/${id}/api`, api)
  }

  updateChatApp(id: string, app: Partial<TChatApp>, updatedAt?: Date, wasWorkbenchOnly = false) {
    const headers = updatedAt ? { 'If-Match': `"${new Date(updatedAt).toISOString()}/${wasWorkbenchOnly}"` } : undefined
    return this.httpClient.put<void>(this.apiBaseUrl + `/${id}/app`, app, { headers })
  }

  getByPrincipalUser(userId: string) {
    return this.httpClient.get<IXpertPrincipalReference | null>(this.apiBaseUrl + `/principal-users/${userId}`)
  }

  // Conversations
  getConversations(id: string, options: PaginationParams<IChatConversation>, timeRange: string[], search?: string) {
    let params = toHttpParams(options)
    const trimmedSearch = search?.trim()
    if (trimmedSearch) {
      params = params.set('search', trimmedSearch)
    }

    return this.httpClient.get<{ items: TChatConversationLog[]; total: number }>(
      this.apiBaseUrl + `/${id}/conversations`,
      {
        params: timeRangeToParams(params, timeRange)
      }
    )
  }

  // Chat App

  chatApp(name: string, request: TChatRequest, options: TChatOptions) {
    return this.fetchEventSource(
      this.baseUrl + this.apiBaseUrl + `/${name}/chat-app`,
      JSON.stringify({
        request,
        options
      })
    )
  }

  getAppConversation(name: string, id: string, options: PaginationParams<IChatConversation>) {
    return this.httpClient.get<IChatConversation>(this.apiBaseUrl + `/${name}/conversation/${id}`, {
      withCredentials: true,
      params: toHttpParams(options)
    })
  }

  getAppConversations(name: string, options: PaginationParams<IChatConversation>) {
    return this.httpClient.get<{ items: IChatConversation[]; total: number }>(
      this.apiBaseUrl + `/${name}/conversation`,
      {
        withCredentials: true,
        params: toHttpParams(options)
      }
    )
  }

  deleteAppConversation(name: string, id: string) {
    return this.httpClient.delete<IChatConversation>(this.apiBaseUrl + `/${name}/conversation/${id}`, {
      withCredentials: true
    })
  }

  updateAppConversation(name: string, id: string, entity: Partial<IChatConversation>) {
    return this.httpClient.put<void>(this.apiBaseUrl + `/${name}/conversation/${id}`, entity, {
      withCredentials: true
    })
  }

  getAppFeedbacks(name: string, id: string) {
    return this.httpClient.get<{ items: IChatMessageFeedback[]; total: number }>(
      this.apiBaseUrl + `/${name}/conversation/${id}/feedbacks`,
      {
        withCredentials: true
      }
    )
  }

  getTriggerProviders() {
    return this.httpClient.get<TWorkflowTriggerMeta[]>(this.apiBaseUrl + `/triggers/providers`)
  }

  getSandboxProviders() {
    return this.httpClient.get<TSandboxProvider[]>(this.apiBaseUrl + `/sandbox/providers`)
  }

  // Statistics

  getDailyConversations(id: string, timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count: number }[]>(
      this.apiBaseUrl + `/${id}/statistics/daily-conversations`,
      {
        params: this.statisticsParams(timeRange, filters)
      }
    )
  }

  getUsageOverview(id: string, timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<ICopilotUsageOverview>(`${this.apiBaseUrl}/${id}/statistics/usage-overview`, {
      params: this.statisticsParams(timeRange, filters)
    })
  }

  getDailyEndUsers(id: string, timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count: number }[]>(
      this.apiBaseUrl + `/${id}/statistics/daily-end-users`,
      {
        params: this.statisticsParams(timeRange, filters)
      }
    )
  }

  getAverageSessionInteractions(id: string, timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count: number }[]>(
      this.apiBaseUrl + `/${id}/statistics/average-session-interactions`,
      {
        params: this.statisticsParams(timeRange, filters)
      }
    )
  }

  getDailyMessages(id: string, timeRange: string[], options?: StatisticsFilters & { currentUserOnly?: boolean }) {
    let params = this.statisticsParams(timeRange, options)
    if (options?.currentUserOnly != null) {
      params = params.append('currentUserOnly', String(options.currentUserOnly))
    }

    return this.httpClient.get<{ date: string; count: number }[]>(
      this.apiBaseUrl + `/${id}/statistics/daily-messages`,
      {
        params
      }
    )
  }

  getStatisticsTokensPerSecond(id: string, timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count: number }[]>(
      this.apiBaseUrl + `/${id}/statistics/tokens-per-second`,
      {
        params: this.statisticsParams(timeRange, filters)
      }
    )
  }

  getStatisticsTokenCost(id: string, timeRange: string[]) {
    return this.httpClient.get<{ date: string; tokens: number; chargedPoints: number | null; model: string }[]>(
      this.apiBaseUrl + `/${id}/statistics/token-costs`,
      {
        params: timeRangeToParams(new HttpParams(), timeRange)
      }
    )
  }

  getStatisticsUserSatisfactionRate(id: string, timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ date: string; count: number }[]>(
      this.apiBaseUrl + `/${id}/statistics/user-satisfaction-rate`,
      {
        params: this.statisticsParams(timeRange, filters)
      }
    )
  }

  getStatisticsXperts(timeRange: string[]) {
    return this.httpClient.get<{ count: number }[]>(this.apiBaseUrl + `/statistics/xperts`, {
      params: timeRangeToParams(new HttpParams(), timeRange)
    })
  }

  getStatisticsXpertConv(timeRange: string[]) {
    return this.httpClient.get<{ slug: string; count: number }[]>(this.apiBaseUrl + `/statistics/xpert-conversations`, {
      params: timeRangeToParams(new HttpParams(), timeRange)
    })
  }

  getStatisticsXpertMessages(timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ slug: string; count: number }[]>(this.apiBaseUrl + `/statistics/xpert-messages`, {
      params: this.statisticsParams(timeRange, filters)
    })
  }

  getStatisticsXpertTokens(timeRange: string[], filters?: StatisticsFilters) {
    return this.httpClient.get<{ slug: string; count: number }[]>(this.apiBaseUrl + `/statistics/xpert-tokens`, {
      params: this.statisticsParams(timeRange, filters)
    })
  }

  getStatisticsXpertIntegrations(timeRange: string[]) {
    return this.httpClient.get<{ slug: string; count: number }[]>(this.apiBaseUrl + `/statistics/xpert-integrations`, {
      params: timeRangeToParams(new HttpParams(), timeRange)
    })
  }

  private statisticsParams(timeRange: string[], filters?: StatisticsFilters) {
    let params = timeRangeToParams(new HttpParams(), timeRange)
    if (filters?.model) {
      params = params.set('model', filters.model)
    }
    if (filters?.userId) {
      params = params.set('userId', filters.userId)
    }

    return params
  }
}

export function injectXpertAPI() {
  return inject(XpertAPIService)
}

/**
 * Handle blob error response
 *
 * @param error
 * @returns
 */
function handleError(error: HttpErrorResponse): Observable<never> {
  if (error.error instanceof Blob) {
    return new Observable<never>((observer) => {
      const reader = new FileReader()
      reader.onload = () => {
        try {
          const errorMessage = JSON.parse(reader.result as string)
          observer.error(errorMessage)
        } catch (e) {
          observer.error({ message: 'Unknown error', details: reader.result })
        }
      }
      reader.onerror = () => {
        observer.error({ message: 'Failed to read error response' })
      }
      reader.readAsText(error.error)
    })
  } else {
    return throwError(() => error)
  }
}

export function injectXperts() {
  const xpertService = inject(XpertAPIService)
  const preferences = injectXpertPreferences()
  const lang = injectLanguage()

  const _xperts = derivedFrom(
    [
      xpertService
        .getMyAll({
          relations: ['createdBy', 'workspace'],
          where: { type: XpertTypeEnum.Agent, latest: true },
          order: { createdAt: OrderTypeEnum.DESC }
        })
        .pipe(map(({ items }) => items)),
      lang
    ],
    pipe(
      map(([roles, lang]) => {
        if ([LanguagesEnum.SimplifiedChinese, LanguagesEnum.Chinese].includes(lang as LanguagesEnum)) {
          return roles?.map((role) => ({ ...role, title: role.titleCN || role.title }))
        } else {
          return roles
        }
      })
    ),
    { initialValue: null }
  )
  const _sortOrder = computed(() => preferences()?.sortOrder)

  const sortedXperts = computed(() => {
    const xperts = _xperts()
    const sortOrder = _sortOrder()
    if (xperts && sortOrder) {
      const sortOrderMap = new Map(sortOrder.map((id, index) => [id, index]))
      return [...xperts].sort(
        (a, b) =>
          (sortOrderMap.get(a.id) ?? 0) - (sortOrderMap.get(b.id) ?? 0) ||
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      )
    }

    return xperts
  })
  return sortedXperts
}
