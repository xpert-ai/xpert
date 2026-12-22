import { HttpClient } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import type { ApiPrincipalResourceScope, IApiKey } from '@xpert-ai/contracts'
import { API_PREFIX } from '../state'
import { API_XPERT_ROLE, API_XPERT_WORKSPACE } from '../constants/app.constants'

export type ApiKeyTarget = Extract<ApiPrincipalResourceScope, { kind: 'assistant' | 'workspace' | 'knowledgebase' }>

@Injectable({ providedIn: 'root' })
export class ApiKeyService {
  readonly #http = inject(HttpClient)

  private endpoint(target: ApiKeyTarget) {
    switch (target.kind) {
      case 'assistant':
        return API_XPERT_ROLE + '/' + encodeURIComponent(target.xpertId) + '/api-keys'
      case 'workspace':
        return API_XPERT_WORKSPACE + '/' + encodeURIComponent(target.workspaceId) + '/api-keys'
      case 'knowledgebase':
        return API_PREFIX + '/knowledgebase/' + encodeURIComponent(target.knowledgebaseId) + '/api-keys'
    }
  }

  list(target: ApiKeyTarget) {
    return this.#http.get<IApiKey[]>(this.endpoint(target))
  }

  create(target: ApiKeyTarget) {
    return this.#http.post<IApiKey>(this.endpoint(target), {})
  }

  revoke(target: ApiKeyTarget, keyId: string) {
    return this.#http.delete<void>(this.endpoint(target) + '/' + encodeURIComponent(keyId))
  }
}
