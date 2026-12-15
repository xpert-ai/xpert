import { HttpClient } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { SystemOnboardingProgress } from '@xpert-ai/contracts'
import { firstValueFrom } from 'rxjs'
import { API_PREFIX, Store } from '../state'

@Injectable({ providedIn: 'root' })
export class OnboardingProgressService {
  readonly #http = inject(HttpClient)
  readonly #store = inject(Store)
  readonly #url = `${API_PREFIX}/system/setup/onboarding`

  async restore() {
    const progress = await firstValueFrom(this.#http.get<SystemOnboardingProgress>(this.#url))
    this.#store.setOrganizationScope(progress.organization)
    return progress
  }

  completeModel() {
    return firstValueFrom(this.#http.post<SystemOnboardingProgress>(`${this.#url}/model-complete`, {}))
  }

  finish() {
    return firstValueFrom(this.#http.post<SystemOnboardingProgress>(`${this.#url}/finish`, {}))
  }
}
