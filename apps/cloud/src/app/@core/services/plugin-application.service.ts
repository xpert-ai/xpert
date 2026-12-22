import type { ApplicationNotificationForm, ApplicationNotificationSettings } from '@xpert-ai/contracts'
import { HttpClient, HttpParams } from '@angular/common/http'
import { inject, Injectable, InjectionToken } from '@angular/core'
import {
  PluginApplicationUpdateInput,
  PluginApplicationUpdateProgress,
  PluginApplicationScope,
  getPluginApplicationScopes,
  PluginApplicationCatalogItem,
  PluginMarketplaceResponse,
  IPluginInstallResult,
  PluginApplicationDetail,
  PluginApplicationSetupInput,
  PluginApplicationBindToolsetInput,
  PluginApplicationBindConnectorInput,
  PluginApplicationStatusSummary
} from '@xpert-ai/contracts'
import { API_PREFIX } from '@cloud/app/@core/state'
import { forkJoin, map, tap } from 'rxjs'
import { XpertWorkspaceService } from './xpert-workspace.service'
import { XpertAPIService } from './xpert.service'

type Definition = PluginApplicationCatalogItem['application']
export type ApplicationCard = Pick<PluginApplicationCatalogItem, 'marketplace' | 'status'> & {
  hasCardImages?: boolean
  imageRevision?: string
  application: Pick<Definition, 'id' | 'pluginName' | 'appName' | 'displayName' | 'description' | 'scope' | 'icon'> & {
    config: Pick<Definition['config'], 'scope' | 'presentation'>
  }
}

export type ManagementScope = 'organization' | 'personal'
export type ManagementTarget = { pluginName: string; appName: string; installationScope: ManagementScope }
export type ManagementList = {
  cards: ApplicationCard[]
  unavailable: { pluginName: string; appName: string }[]
}
type ResourceCounts = { assistants: number; knowledgebases: number; toolsets: number; connectors: number }
type BusinessImpact = {
  linkedProjects: number
  appointments: number
  activeAppointments: number
  notifications: number
  deliveries: number
  savedSettings: boolean
  retained: boolean
}
export type ApplicationManagement = {
  state: 'new' | 'retained' | 'unbound' | 'missing' | 'conflict' | 'removed' | 'archived' | 'busy' | 'draft' | 'bound'
  canReset: boolean
  canDiscard?: boolean
  missing?: string[]
  workspace?: { id: string; name: string }
  resources?: ResourceCounts
  business?: BusinessImpact
}
export type ResetImpact = {
  workspaceName: string
  resources: ResourceCounts & { other: number; conversations: number | null; documents: number | null }
  business: BusinessImpact
  occupyingProjects: number
  externalAssistants: number
  version: string | null
}
export type ResetOutcome = 'deleted' | 'archived'

const MARKETPLACE_APPLICATIONS_API = `${API_PREFIX}/plugin/marketplace/applications`

export const PLUGIN_APPLICATION_API = new InjectionToken<string>('Plugin application API', {
  providedIn: 'root',
  factory: () => `${API_PREFIX}/plugin-applications`
})

/** Typed client for the host-governed plugin application control plane. */
@Injectable({ providedIn: 'root' })
export class PluginApplicationService {
  readonly #http = inject(HttpClient)
  readonly #baseUrl = inject(PLUGIN_APPLICATION_API)
  readonly #workspaces = inject(XpertWorkspaceService)
  readonly #xperts = inject(XpertAPIService)

  getCards() {
    return this.#http.get<ApplicationCard[]>(`${this.#baseUrl}/catalog/cards`)
  }

  managementList(installationScope: ManagementScope) {
    return this.#http.get<ManagementList>(this.#baseUrl + '/management', { params: { installationScope } })
  }

  managementDetail(target: ManagementTarget) {
    return this.#http.get<ApplicationManagement>(this.#baseUrl + '/management/detail', { params: target })
  }

  managementOwner(workspaceId: string) {
    return this.#http.get<ManagementTarget>(this.#baseUrl + '/management/owner', { params: { workspaceId } })
  }

  discardConfiguration(target: ManagementTarget) {
    return this.#http.post<PluginApplicationStatusSummary>(this.#baseUrl + '/discard-configuration', target)
  }

  previewReset(target: ManagementTarget) {
    return this.#http.post<ResetImpact>(this.#baseUrl + '/reset-preview', target)
  }

  resetApplication(target: ManagementTarget, version: string, acknowledgeArchive: boolean) {
    return this.#http.post<{ outcome: ResetOutcome }>(this.#baseUrl + '/reset', {
      ...target,
      version,
      ...(acknowledgeArchive && { acknowledgeArchive: true })
    })
  }

  getCardImages(pluginName: string, appName: string) {
    return this.#http.get<{ cover: string | null; icon: string | null }>(`${this.#baseUrl}/catalog/images`, {
      params: { pluginName, appName }
    })
  }

  getMarketplaceApplications() {
    return this.#http.get<PluginMarketplaceResponse>(`${MARKETPLACE_APPLICATIONS_API}/catalog`)
  }

  ensureMarketplacePlugin(pluginName: string, appName: string) {
    return this.#http.post<IPluginInstallResult>(MARKETPLACE_APPLICATIONS_API + '/ensure-plugin', {
      pluginName,
      appName,
      installationScope: 'organization'
    })
  }

  getStatuses(installationScope?: PluginApplicationScope) {
    return this.#http.get<PluginApplicationStatusSummary[]>(`${this.#baseUrl}/status`, {
      params: this.scopeParams(installationScope)
    })
  }

  getCatalog(installationScope?: PluginApplicationScope) {
    const url = `${this.#baseUrl}/catalog`
    if (installationScope) {
      return this.#http.get<PluginApplicationCatalogItem[]>(url, { params: this.scopeParams(installationScope) })
    }
    return forkJoin([
      this.#http.get<PluginApplicationCatalogItem[]>(url),
      this.#http.get<PluginApplicationCatalogItem[]>(url, { params: this.scopeParams('personal') })
    ]).pipe(
      map(([defaults, personal]) =>
        defaults.map((item) =>
          getPluginApplicationScopes(item.application.config.scope).includes('personal')
            ? (personal.find((candidate) => candidate.application.id === item.application.id) ?? item)
            : item
        )
      )
    )
  }

  getDetail(pluginName: string, appName: string, installationScope?: PluginApplicationScope) {
    const params = this.scopeParams(installationScope).set('pluginName', pluginName).set('appName', appName)
    return this.#http.get<PluginApplicationDetail>(`${this.#baseUrl}/detail`, { params })
  }

  private scopeParams(installationScope?: PluginApplicationScope) {
    return installationScope ? new HttpParams().set('installationScope', installationScope) : new HttpParams()
  }

  getUpdateProgress(input: PluginApplicationSetupInput) {
    const params = this.scopeParams(input.installationScope)
      .set('pluginName', input.pluginName)
      .set('appName', input.appName)
    return this.#http.get<PluginApplicationUpdateProgress | null>(`${this.#baseUrl}/update`, {
      params
    })
  }

  updateApplication(input: PluginApplicationUpdateInput) {
    return this.#http.post<PluginApplicationUpdateProgress>(`${this.#baseUrl}/update`, input).pipe(
      tap((release) => {
        if (release.status === 'completed') {
          this.#workspaces.refresh()
          this.#xperts.refresh()
        }
      })
    )
  }

  notificationSettings(app: PluginApplicationSetupInput) {
    const params = this.scopeParams(app.installationScope).set('pluginName', app.pluginName).set('appName', app.appName)
    return this.#http.get<ApplicationNotificationForm>(`${this.#baseUrl}/notification-settings`, {
      params
    })
  }

  saveNotificationSettings(app: PluginApplicationSetupInput, notifications: ApplicationNotificationSettings) {
    return this.#http.put<ApplicationNotificationForm>(`${this.#baseUrl}/notification-settings`, {
      ...app,
      notifications
    })
  }

  refreshResources() {
    this.#workspaces.refresh()
    this.#xperts.refresh()
  }

  prepare(input: PluginApplicationSetupInput) {
    return this.#http.post<PluginApplicationStatusSummary>(`${this.#baseUrl}/prepare`, input)
  }

  bindToolset(input: PluginApplicationBindToolsetInput) {
    return this.#http.post<PluginApplicationStatusSummary>(`${this.#baseUrl}/bind-toolset`, input)
  }

  bindConnector(input: PluginApplicationBindConnectorInput) {
    return this.#http.post<PluginApplicationStatusSummary>(`${this.#baseUrl}/bind-connector`, input)
  }
}
