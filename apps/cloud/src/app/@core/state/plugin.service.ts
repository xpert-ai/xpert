import { inject, Injectable } from '@angular/core'
import { HttpContext, HttpParams } from '@angular/common/http'
import { API_PREFIX } from './constants'
import {
  IPlugin,
  IPluginConfiguration,
  IPluginComponentDefinition,
  IPluginComponentDocument,
  IPluginResourceComponentState,
  IPluginMcpServerActivationResult,
  IPluginMcpServerConnectionInfo,
  IPluginMcpServerCredentialResult,
  IPluginResourceInstallResult,
  IPluginDescriptor,
  IPluginInstallInput,
  IPluginInstallResult,
  IPluginLatestVersionStatus,
  IPluginUninstallResult,
  IPluginUpdateResult,
  PluginResourceInstallWorkspaceInput,
  PluginResourceInstallOrganizationInput,
  PluginResourceInstallXpertInput,
  PluginMarketplaceAuthor,
  PluginMarketplaceDetailItem,
  PluginMarketplaceDownloads,
  PluginMarketplaceItem,
  PluginMarketplaceOperationSummary,
  PluginMarketplaceRegistryItem,
  PluginMarketplaceRegistryItemInput,
  PluginMarketplaceRegistrySection,
  PluginMarketplaceResponse,
  PluginMarketplaceSourceInput,
  PluginMarketplaceSourceResponse,
  PluginMarketplaceSourceResponseType,
  PluginMarketplaceSourceType
} from './types'
import { OrganizationBaseCrudService } from './organization-base-crud.service'
import { PluginMarketplaceCache } from './marketplace/plugin-marketplace-cache'

import { TENANT_SCOPE_REQUEST } from '../auth/http-context'

const API_BASE = API_PREFIX + '/plugin'

export type IPluginMarketplaceSourceType = PluginMarketplaceSourceType
export type IPluginMarketplaceSourceResponseType = PluginMarketplaceSourceResponseType
export type IPluginMarketplaceRegistrySection = PluginMarketplaceRegistrySection
export type IPluginMarketplaceSource = PluginMarketplaceSourceResponse
export type IPluginMarketplaceSourceInput = PluginMarketplaceSourceInput
export type IPluginMarketplaceRegistryItem = PluginMarketplaceRegistryItem
export type IPluginMarketplaceRegistryItemInput = PluginMarketplaceRegistryItemInput
export type IPluginMarketplaceAuthor = PluginMarketplaceAuthor
export type IPluginMarketplaceDownloads = PluginMarketplaceDownloads
export type IPluginMarketplaceOperationSummary = PluginMarketplaceOperationSummary
export type IPluginMarketplaceItem = PluginMarketplaceItem
export type IPluginMarketplaceDetailItem = PluginMarketplaceDetailItem
export type IPluginMarketplaceResponse = PluginMarketplaceResponse

@Injectable({ providedIn: 'root' })
export class PluginAPIService extends OrganizationBaseCrudService<IPlugin> {
  private readonly marketplaceCache = new PluginMarketplaceCache()
  constructor() {
    super(API_BASE)
  }

  getPlugins() {
    return this.httpClient.get<IPluginDescriptor[]>(this.apiBaseUrl)
  }

  getPluginComponents(pluginName: string) {
    return this.httpClient.get<{ items: IPluginComponentDefinition[] }>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/components`
    )
  }

  getPluginSkillDocument(pluginName: string, componentKey: string) {
    return this.httpClient.get<IPluginComponentDocument>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/components/skill/${encodeURIComponent(componentKey)}/document`
    )
  }

  getPluginResourceStates(
    pluginName: string,
    params:
      | { target: 'organization' }
      | { target: 'workspace'; workspaceId: string }
      | { target: 'xpert'; workspaceId?: string; xpertId: string; agentKey?: string }
  ) {
    let httpParams = new HttpParams().set('target', params.target)
    if ('workspaceId' in params && params.workspaceId) {
      httpParams = httpParams.set('workspaceId', params.workspaceId)
    }
    if (params.target === 'xpert') {
      httpParams = httpParams.set('xpertId', params.xpertId)
      if (params.agentKey) {
        httpParams = httpParams.set('agentKey', params.agentKey)
      }
    }

    return this.httpClient.get<{ items: IPluginResourceComponentState[] }>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/resources/state`,
      {
        params: httpParams
      }
    )
  }

  installResourcesToWorkspace(pluginName: string, input: PluginResourceInstallWorkspaceInput) {
    return this.httpClient.post<IPluginResourceInstallResult>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/resources/install-workspace`,
      input
    )
  }

  installResourcesToOrganization(pluginName: string, input: PluginResourceInstallOrganizationInput) {
    return this.httpClient.post<IPluginResourceInstallResult>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/resources/install-organization`,
      input
    )
  }

  installResourcesToXpert(pluginName: string, input: PluginResourceInstallXpertInput) {
    return this.httpClient.post<IPluginResourceInstallResult>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/resources/install-xpert`,
      input
    )
  }

  enablePluginMcpServer(pluginName: string, componentKey: string) {
    return this.httpClient.post<IPluginMcpServerActivationResult>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/resources/mcp/${encodeURIComponent(componentKey)}/enable`,
      {}
    )
  }

  disablePluginMcpServer(pluginName: string, componentKey: string) {
    return this.httpClient.post<IPluginResourceComponentState['installation']>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/resources/mcp/${encodeURIComponent(componentKey)}/disable`,
      {}
    )
  }

  getPluginMcpServerConnectionInfo(pluginName: string, componentKey: string) {
    return this.httpClient.get<IPluginMcpServerConnectionInfo>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/resources/mcp/${encodeURIComponent(componentKey)}/connection-info`
    )
  }

  getPluginMcpServerCredential(pluginName: string, componentKey: string) {
    return this.httpClient.post<IPluginMcpServerCredentialResult>(
      `${this.apiBaseUrl}/${encodeURIComponent(pluginName)}/resources/mcp/${encodeURIComponent(componentKey)}/credential`,
      {}
    )
  }

  getMarketplace(params?: { targetApp?: string; sourceId?: string; search?: string; view?: 'summary' }) {
    let httpParams = new HttpParams()
    if (params?.targetApp) {
      httpParams = httpParams.set('targetApp', params.targetApp)
    }
    if (params?.sourceId) {
      httpParams = httpParams.set('sourceId', params.sourceId)
    }
    if (params?.search) {
      httpParams = httpParams.set('search', params.search)
    }

    if (params?.view) {
      httpParams = httpParams.set('view', params.view)
    }
    const load = () =>
      this.httpClient.get<IPluginMarketplaceResponse>(`${this.apiBaseUrl}/marketplace`, {
        params: httpParams
      })
    if (params?.view !== 'summary' || !this.store.userId) {
      return load()
    }
    const key = JSON.stringify([this.store.userId, this.store.user?.tenantId, this.store.activeScope, params])
    return this.marketplaceCache.get(key, load)
  }

  getMarketplacePlugin(params: { name: string; targetApp?: string; sourceId?: string }) {
    return this.httpClient.get<IPluginMarketplaceItem>(
      `${this.apiBaseUrl}/marketplace/${encodeURIComponent(params.name)}`,
      {
        params: {
          ...(params.targetApp ? { targetApp: params.targetApp } : {}),
          ...(params.sourceId ? { sourceId: params.sourceId } : {})
        }
      }
    )
  }

  getMarketplaceIcon(params: { name: string; hash: string; sourceId?: string; targetApp?: string }) {
    return this.httpClient.get(`${this.apiBaseUrl}/marketplace/assets/icon`, {
      params: {
        name: params.name,
        hash: params.hash,
        ...(params.sourceId ? { sourceId: params.sourceId } : {}),
        ...(params.targetApp ? { targetApp: params.targetApp } : {})
      },
      responseType: 'blob'
    })
  }

  getPublicMarketplace(params?: { targetApp?: string }) {
    let httpParams = new HttpParams()
    if (params?.targetApp) {
      httpParams = httpParams.set('targetApp', params.targetApp)
    }

    return this.httpClient.get<IPluginMarketplaceResponse>(`${this.apiBaseUrl}/marketplace/public`, {
      params: httpParams
    })
  }

  getMarketplacePluginDetail(params: { name: string; targetApp?: string; sourceId?: string; locale?: string }) {
    let httpParams = new HttpParams().set('name', params.name)
    if (params.targetApp) {
      httpParams = httpParams.set('targetApp', params.targetApp)
    }
    if (params.sourceId) {
      httpParams = httpParams.set('sourceId', params.sourceId)
    }
    if (params.locale) {
      httpParams = httpParams.set('locale', params.locale)
    }

    return this.httpClient.get<IPluginMarketplaceDetailItem>(`${this.apiBaseUrl}/marketplace/detail`, {
      params: httpParams
    })
  }

  getMarketplaceSources() {
    return this.httpClient.get<{ items: IPluginMarketplaceSource[] }>(`${this.apiBaseUrl}/marketplace/sources`)
  }

  createMarketplaceSource(input: IPluginMarketplaceSourceInput) {
    return this.httpClient.post<IPluginMarketplaceSource>(`${this.apiBaseUrl}/marketplace/sources`, input)
  }

  refreshMarketplaceSource(sourceId: string) {
    return this.httpClient.post<IPluginMarketplaceSource>(
      `${this.apiBaseUrl}/marketplace/sources/${encodeURIComponent(sourceId)}/refresh`,
      {}
    )
  }

  refreshMarketplaceSources() {
    return this.httpClient.post<{
      items: Array<IPluginMarketplaceSource & { total?: number }>
      errors?: Array<{ sourceId: string; sourceName: string; message: string }>
    }>(`${this.apiBaseUrl}/marketplace/sources/refresh`, {})
  }

  getMarketplaceRegistryItems() {
    return this.httpClient.get<{ items: IPluginMarketplaceRegistryItem[] }>(`${this.apiBaseUrl}/marketplace/registry`)
  }

  createMarketplaceRegistryItem(input: IPluginMarketplaceRegistryItemInput) {
    return this.httpClient.post<IPluginMarketplaceRegistryItem>(`${this.apiBaseUrl}/marketplace/registry`, input)
  }

  updateMarketplaceRegistryItem(id: string, input: IPluginMarketplaceRegistryItemInput) {
    return this.httpClient.put<IPluginMarketplaceRegistryItem>(
      `${this.apiBaseUrl}/marketplace/registry/${encodeURIComponent(id)}`,
      input
    )
  }

  deleteMarketplaceRegistryItem(id: string) {
    return this.httpClient.delete<{ success: boolean }>(
      `${this.apiBaseUrl}/marketplace/registry/${encodeURIComponent(id)}`
    )
  }

  install(input: IPluginInstallInput, tenantScope = false) {
    return this.httpClient.post<IPluginInstallResult>(this.apiBaseUrl, input, {
      context: new HttpContext().set(TENANT_SCOPE_REQUEST, tenantScope)
    })
  }

  installArchive(file: File, config?: Record<string, any>) {
    const formData = new FormData()
    formData.append('file', file, file.name || 'plugin-archive')
    if (config) {
      formData.append('config', JSON.stringify(config))
    }

    return this.httpClient.post<IPluginInstallResult>(`${this.apiBaseUrl}/archive`, formData)
  }

  getByNames(names: string[], tenantScope = false) {
    return this.httpClient.post<IPluginDescriptor[]>(
      `${this.apiBaseUrl}/by-names`,
      { names },
      { context: new HttpContext().set(TENANT_SCOPE_REQUEST, tenantScope) }
    )
  }

  getLatestVersions(names?: string[], forceRefresh = false) {
    return this.httpClient.post<IPluginLatestVersionStatus[]>(`${this.apiBaseUrl}/latest-versions`, {
      ...(names?.length ? { names } : {}),
      ...(forceRefresh ? { forceRefresh: true } : {})
    })
  }

  getConfiguration(pluginName: string) {
    return this.httpClient.post<IPluginConfiguration>(`${this.apiBaseUrl}/configuration`, { pluginName })
  }

  saveConfiguration(pluginName: string, config: Record<string, any>) {
    return this.httpClient.put<IPluginConfiguration>(`${this.apiBaseUrl}/configuration`, { pluginName, config })
  }

  update(pluginName: string) {
    return this.httpClient.post<IPluginUpdateResult>(`${this.apiBaseUrl}/update`, { pluginName })
  }

  refresh(pluginName: string) {
    return this.httpClient.post<IPluginInstallResult>(`${this.apiBaseUrl}/refresh`, { pluginName })
  }

  uninstall(names: string[], organizationId?: string, scopeKey?: string) {
    return this.httpClient.delete<IPluginUninstallResult>(`${this.apiBaseUrl}/uninstall`, {
      body: { names, ...(organizationId ? { organizationId } : {}), ...(scopeKey ? { scopeKey } : {}) }
    })
  }
}

export function injectPluginAPI() {
  return inject(PluginAPIService)
}
