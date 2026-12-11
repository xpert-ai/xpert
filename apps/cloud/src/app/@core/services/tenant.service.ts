import { ManualRetentionPreview, ManualRetentionRange, ManualRetentionResult } from '@xpert-ai/contracts'
import { HttpClient } from '@angular/common/http'
import { Injectable, inject } from '@angular/core'
import { API_PREFIX } from '@cloud/app/@core/state'
import { catchError, firstValueFrom, map, of } from 'rxjs'
import { ITenant, ITenantCreateInput, ITenantSetting } from '../types'
import { resolveTenantFromHostname } from './tenant-hostname'

@Injectable({ providedIn: 'root' })
export class TenantService {
  private readonly key = 'tenant'
  private readonly http = inject(HttpClient)

  API_URL = `${API_PREFIX}/tenant`

  readonly #isOnboarded = this.http.get<ITenant | null>(`${this.API_URL}/onboard`).pipe(
    map((result): { tenant?: ITenant; error?: Error } => ({ tenant: result })),
    catchError((err) => of<{ tenant?: ITenant; error?: Error }>({ error: err }))
  )

  create(createInput: ITenantCreateInput): Promise<ITenant> {
    return firstValueFrom(this.http.post<ITenant>(`${this.API_URL}`, createInput))
  }
  getOnboard() {
    return this.#isOnboarded
  }
  onboard(createInput: ITenantCreateInput): Promise<ITenant> {
    return firstValueFrom(this.http.post<ITenant>(`${this.API_URL}/onboard`, createInput))
  }

  async getSettings() {
    return firstValueFrom(this.http.get<ITenantSetting>(`${API_PREFIX}/tenant-setting`))
  }

  async saveSettings(request: ITenantSetting) {
    return firstValueFrom(this.http.post<ITenantSetting>(`${API_PREFIX}/tenant-setting`, request))
  }

  canManageRetention() {
    return this.http.get<boolean>(`${API_PREFIX}/tenant-setting/retention-access`)
  }

  previewCleanup(range: ManualRetentionRange): Promise<ManualRetentionPreview> {
    return firstValueFrom(this.http.post<ManualRetentionPreview>(`${API_PREFIX}/data-retention/preview`, range))
  }

  executeCleanup(previewToken: string): Promise<ManualRetentionResult> {
    return firstValueFrom(
      this.http.post<ManualRetentionResult>(`${API_PREFIX}/data-retention/execute`, { previewToken, confirmed: true })
    )
  }

  generateDemo(id: string) {
    return this.http.post<ITenant>(`${this.API_URL}/${id}/demo`, {})
  }

  /**
   * Get current tenant from query param, subdomain or localStorage
   * @returns tenant id
   */
  getTenant(): string {
    // 1) query param
    const url = new URL(window.location.href)
    const qp = url.searchParams.get('tenant')
    if (qp) {
      this.setTenant(qp)
      return qp
    }

    // 2) subdomain: <tenant>.app.xpertai.cn
    const sub = resolveTenantFromHostname(window.location.hostname)
    if (sub) {
      this.setTenant(sub)
      return sub
    }

    // 3) localStorage fallback
    return localStorage.getItem(this.key) || 'default'
  }

  /**
   * Set tenant to localStorage
   */
  setTenant(tenant: string) {
    localStorage.setItem(this.key, tenant)
  }
}
