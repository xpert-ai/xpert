import type {
  ApplicationNotificationForm,
  ApplicationNotificationSettings,
  AssistantSharingGroup,
  AssistantSharingUser
} from '@xpert-ai/contracts'
import { HttpClient, HttpParams } from '@angular/common/http'
import { inject, Injectable, InjectionToken } from '@angular/core'
import {
  OrganizationApplicationSettings,
  OrganizationApplicationSetupForm,
  PluginApplicationUpdateInput,
  PluginApplicationUpdateProgress,
  PluginApplicationScope,
  getPluginApplicationScopes,
  PluginApplicationCatalogItem,
  PluginMarketplaceResponse,
  PluginApplicationDetail,
  PluginApplicationInitializeInput,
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

export const MARKETPLACE_APPLICATIONS_API = `${API_PREFIX}/plugin/marketplace/applications`

export const PLUGIN_APPLICATION_API = new InjectionToken<string>('Plugin application API', {
  providedIn: 'root',
  factory: () => `${API_PREFIX}/plugin-applications`
})

export type SharingTarget = 'users' | 'groups'
export type RoleRecipient = { value: string; label: string }
export type RoleRecipients = Record<SharingTarget, RoleRecipient[]>
export type RoleSharing = {
  canManage: boolean
  canUseGroups: boolean
  rows: Record<string, RoleRecipients & { revision: string | null }>
}
export type RoleSharingChanges = Record<string, { userIds: string[]; groupIds: string[]; revision: string | null }>

function memberOptions(users: AssistantSharingUser[]): RoleRecipient[] {
  return users.flatMap((user) => {
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username
    const label = [name, user.email].filter(Boolean).join(' · ')
    return user.id && label ? [{ value: user.id, label }] : []
  })
}

function groupOptions(groups: AssistantSharingGroup[]): RoleRecipient[] {
  return groups.map(({ id, name }) => ({ value: id, label: name }))
}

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

  getCardImages(pluginName: string, appName: string) {
    return this.#http.get<{ cover: string | null; icon: string | null }>(`${this.#baseUrl}/catalog/images`, {
      params: { pluginName, appName }
    })
  }

  getMarketplaceApplications() {
    return this.#http.get<PluginMarketplaceResponse>(`${MARKETPLACE_APPLICATIONS_API}/catalog`)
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

  organizationSettings(app: PluginApplicationSetupInput) {
    const params = this.scopeParams(app.installationScope).set('pluginName', app.pluginName).set('appName', app.appName)
    return this.#http.get<OrganizationApplicationSetupForm>(`${this.#baseUrl}/organization-settings`, {
      params
    })
  }

  completeOrganizationSettings(
    app: PluginApplicationSetupInput,
    organizationSettings: OrganizationApplicationSettings
  ) {
    return this.#http.put<{ revision: number }>(`${this.#baseUrl}/organization-settings`, {
      ...app,
      organizationSettings
    })
  }

  roleSharing({ pluginName, appName }: PluginApplicationSetupInput) {
    type Row = { users: AssistantSharingUser[]; groups: AssistantSharingGroup[]; revision: string | null }
    return this.#http
      .get<{ canManage: boolean; canUseGroups: boolean; rows: Record<string, Row> }>(`${this.#baseUrl}/role-sharing`, {
        params: { pluginName, appName, installationScope: 'organization' }
      })
      .pipe(
        map(
          ({ canManage, canUseGroups, rows }): RoleSharing => ({
            canManage,
            canUseGroups,
            rows: Object.fromEntries(
              Object.entries(rows).map(([key, row]) => [
                key,
                { users: memberOptions(row.users), groups: groupOptions(row.groups), revision: row.revision }
              ])
            )
          })
        )
      )
  }

  roleSharingCandidates(
    { pluginName, appName }: PluginApplicationSetupInput,
    target: SharingTarget,
    search: string,
    skip: number
  ) {
    const params = { pluginName, appName, installationScope: 'organization', search, skip }
    const url = `${this.#baseUrl}/role-sharing/${target}`
    return target === 'users'
      ? this.#http
          .get<{ items: AssistantSharingUser[]; total: number }>(url, { params })
          .pipe(map(({ items, total }) => ({ items: memberOptions(items), total })))
      : this.#http
          .get<{ items: AssistantSharingGroup[]; total: number }>(url, { params })
          .pipe(map(({ items, total }) => ({ items: groupOptions(items), total })))
  }

  initialize(input: PluginApplicationInitializeInput, sharing?: RoleSharingChanges) {
    const request =
      sharing && Object.keys(sharing).length
        ? this.#http.post<PluginApplicationStatusSummary>(`${this.#baseUrl}/initialize-with-sharing`, {
            initialization: input,
            sharing
          })
        : this.#http.post<PluginApplicationStatusSummary>(`${this.#baseUrl}/initialize`, input)
    return request.pipe(
      tap((status) => {
        if (status.status === 'ready') {
          this.#workspaces.refresh()
          this.#xperts.refresh()
        }
      })
    )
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

  discardConfiguration(input: PluginApplicationSetupInput) {
    return this.#http
      .post<PluginApplicationStatusSummary>(`${this.#baseUrl}/discard-configuration`, input)
      .pipe(tap(() => this.#workspaces.refresh()))
  }
}
