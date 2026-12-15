import { HttpClient } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { firstValueFrom } from 'rxjs'
import { API_PREFIX } from '../state'
import type { BosiCapability, BosiOnboardingCatalog, BosiOnboardingChoice, BosiSetup } from '@xpert-ai/contracts'

@Injectable({ providedIn: 'root' })
export class BosiService {
  private readonly http = inject(HttpClient)
  private readonly url = API_PREFIX + '/assistant-binding/bosi'
  setup(capabilities: BosiCapability[] = []) {
    return firstValueFrom(
      this.http.get<BosiSetup>(`${this.url}/setup`, { params: { capabilities: capabilities.join(','), client: 'web' } })
    )
  }
  create(capabilities: BosiCapability[], modelId: string) {
    return firstValueFrom(this.http.post<BosiSetup>(`${this.url}/bootstrap`, { capabilities, modelId, client: 'web' }))
  }
  welcome() {
    return firstValueFrom(this.http.post<BosiSetup>(`${this.url}/welcome`, {}))
  }
  catalog() {
    return firstValueFrom(this.http.post<BosiOnboardingCatalog>(`${this.url}/onboarding`, {}))
  }
  choose(choice: BosiOnboardingChoice) {
    return firstValueFrom(this.http.post<BosiOnboardingCatalog>(`${this.url}/onboarding/choice`, choice))
  }
  connect(provider: string) {
    return firstValueFrom(
      this.http.post<{ workspaceId: string; bindingId: string }>(`${this.url}/onboarding/connection`, { provider })
    )
  }
}
