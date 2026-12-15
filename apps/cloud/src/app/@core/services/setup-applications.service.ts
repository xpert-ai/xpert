import { HttpClient } from '@angular/common/http'
import { inject, Injectable, InjectionToken } from '@angular/core'
import type { SetupApplicationsContext, SetupApplicationCatalogItem, IPluginInstallResult } from '@xpert-ai/contracts'
import { API_PREFIX } from '../state/constants'

export const SETUP_APPLICATIONS_API = new InjectionToken<string>('Setup applications API', {
  providedIn: 'root',
  factory: () => `${API_PREFIX}/system/setup/apps`
})

@Injectable({ providedIn: 'root' })
export class SetupApplicationsService {
  readonly #http = inject(HttpClient)
  readonly #url = inject(SETUP_APPLICATIONS_API)
  context() {
    return this.#http.get<SetupApplicationsContext>(`${this.#url}/context`)
  }

  catalog() {
    return this.#http.get<SetupApplicationCatalogItem[]>(`${this.#url}/catalog`)
  }

  ensurePlugin(pluginName: string, appName: string) {
    return this.#http.post<IPluginInstallResult>(`${this.#url}/ensure-plugin`, {
      pluginName,
      appName,
      installationScope: 'organization'
    })
  }
}
