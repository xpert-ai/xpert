import { HttpClient } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import type { SetupApplicationsContext, SetupApplicationCatalogItem, IPluginInstallResult } from '@xpert-ai/contracts'
import { API_PREFIX } from '../state/constants'

@Injectable({ providedIn: 'root' })
export class SetupApplicationsService {
  readonly #http = inject(HttpClient)
  context() {
    return this.#http.get<SetupApplicationsContext>(`${API_PREFIX}/system/setup/apps/context`)
  }

  catalog() {
    return this.#http.get<SetupApplicationCatalogItem[]>(`${API_PREFIX}/system/setup/apps/catalog`)
  }

  ensurePlugin(pluginName: string, appName: string) {
    return this.#http.post<IPluginInstallResult>(`${API_PREFIX}/system/setup/apps/ensure-plugin`, {
      pluginName,
      appName,
      installationScope: 'organization'
    })
  }
}
