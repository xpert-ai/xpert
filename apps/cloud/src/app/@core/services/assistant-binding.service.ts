import { HttpClient, HttpErrorResponse } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { catchError, defer, finalize, map, Observable, shareReplay, Subject, tap, throwError } from 'rxjs'
import { Store } from '../state/store.service'
import {
  AssistantBindingScope,
  AssistantCode,
  IAssistantBinding,
  IAssistantBindingUserPreference,
  IAssistantBindingUserPreferenceUpsertInput,
  IAssistantBindingUpsertInput,
  IPagination,
  IResolvedAssistantBinding,
  IXpert
} from '../types'
import { API_PREFIX } from '@cloud/app/@core/state'

const API_ASSISTANT_BINDING = API_PREFIX + '/assistant-binding'

export type AssistantBindingChange = {
  code: AssistantCode
  scope: AssistantBindingScope
}

@Injectable({ providedIn: 'root' })
export class AssistantBindingService {
  readonly #http = inject(HttpClient)
  readonly #store = inject(Store)
  readonly #pending = new Map<string, Observable<IXpert[]>>()
  readonly #changes = new Subject<AssistantBindingChange>()
  readonly changes$ = this.#changes.asObservable()

  refreshPersonalBinding() {
    this.#changes.next({ code: AssistantCode.BOSI, scope: AssistantBindingScope.USER })
  }

  getByScope(scope: AssistantBindingScope) {
    return this.#http.get<IAssistantBinding[]>(API_ASSISTANT_BINDING, {
      params: {
        scope
      }
    })
  }

  get(code: AssistantCode, scope: AssistantBindingScope) {
    return this.#http.get<IAssistantBinding | null>(`${API_ASSISTANT_BINDING}/${code}`, {
      params: {
        scope
      }
    })
  }

  getPreference(code: AssistantCode, scope: AssistantBindingScope) {
    return this.#http.get<IAssistantBindingUserPreference | null>(`${API_ASSISTANT_BINDING}/${code}/preference`, {
      params: {
        scope
      }
    })
  }

  isWorkspaceAssistantAvailable() {
    return this.#http
      .get<{ available: boolean }>(`${API_ASSISTANT_BINDING}/workspace/availability`)
      .pipe(map(({ available }) => available))
  }

  getEffective(code: AssistantCode) {
    return this.#http.get<IResolvedAssistantBinding>(`${API_ASSISTANT_BINDING}/effective/${code}`)
  }

  getAvailableXperts(scope: AssistantBindingScope, code: AssistantCode) {
    return defer(() => {
      const key = JSON.stringify([this.#store.userId, this.#store.user?.tenantId, this.#store.activeScope, scope, code])
      const pending = this.#pending.get(key)
      if (pending) return pending
      const request = this.#http
        .get<IXpert[] | IPagination<IXpert>>(`${API_ASSISTANT_BINDING}/xperts`, {
          params: { scope, code }
        })
        .pipe(
          map((response) => unwrapAssistantBindingItems(response)),
          finalize(() => {
            if (this.#pending.get(key) === request) this.#pending.delete(key)
          }),
          shareReplay({ bufferSize: 1, refCount: true })
        )
      this.#pending.set(key, request)
      return request
    })
  }

  resolveAvailableXpert(identifier: string) {
    return this.#http
      .get<IXpert | null>(`${API_ASSISTANT_BINDING}/xperts/resolve/${encodeURIComponent(identifier)}`)
      .pipe(
        // During rolling upgrades an older API may not expose the single-item route yet.
        catchError((error: unknown) => {
          if (!(error instanceof HttpErrorResponse) || error.status !== 404) return throwError(() => error)
          return this.getAvailableXperts(AssistantBindingScope.USER, AssistantCode.CLAWXPERT).pipe(
            map((items) => items.find((item) => item.slug === identifier || item.id === identifier) ?? null)
          )
        })
      )
  }

  upsert(input: IAssistantBindingUpsertInput) {
    return this.#http
      .post<IAssistantBinding>(API_ASSISTANT_BINDING, input)
      .pipe(tap((binding) => this.notifyChange(binding?.code ?? input.code, binding?.scope ?? input.scope)))
  }

  upsertPreference(code: AssistantCode, input: IAssistantBindingUserPreferenceUpsertInput) {
    return this.#http.post<IAssistantBindingUserPreference>(`${API_ASSISTANT_BINDING}/${code}/preference`, input)
  }

  delete(code: AssistantCode, scope: AssistantBindingScope) {
    return this.#http
      .delete(`${API_ASSISTANT_BINDING}/${code}`, {
        params: {
          scope
        }
      })
      .pipe(tap(() => this.notifyChange(code, scope)))
  }

  private notifyChange(code: AssistantCode, scope: AssistantBindingScope) {
    this.#changes.next({ code, scope })
  }
}

function unwrapAssistantBindingItems<T>(response: T[] | IPagination<T> | null | undefined): T[] {
  if (Array.isArray(response)) {
    return response
  }

  return Array.isArray(response?.items) ? response.items : []
}
