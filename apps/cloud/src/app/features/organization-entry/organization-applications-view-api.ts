import { HttpClient, HttpErrorResponse } from '@angular/common/http'
import { Injectable, inject } from '@angular/core'
import { catchError, map, throwError } from 'rxjs'
import type { XpertExtensionViewManifest, XpertViewActionResult, XpertViewDataResult } from '@xpert-ai/contracts'
import { API_PREFIX } from '@cloud/app/@core/state'
import { ViewExtensionApiService } from '@cloud/app/@core/services/view-extension-api.service'

// The organization guide is available before users have a chat or a workspace.
@Injectable()
export class OrganizationApplicationsViewApi extends ViewExtensionApiService {
  readonly #http = inject(HttpClient)

  private base(id: string) {
    return `${API_PREFIX}/organization/application-views/${encodeURIComponent(id)}/setup`
  }

  manifest(id: string) {
    return this.#http.get<XpertExtensionViewManifest>(this.base(id) + '/manifest')
  }

  override getRemoteComponentEntry(_type: string, id: string) {
    return this.#http.get<{ html: string }>(this.base(id) + '/entry').pipe(map((entry) => entry.html))
  }

  override getViewData(_type: string, id: string) {
    return this.#http.get<XpertViewDataResult>(this.base(id) + '/data')
  }

  override executeAction(
    _type: string,
    id: string,
    _key: string,
    actionKey: string,
    body: { input?: Record<string, unknown> | null }
  ) {
    return this.#http
      .post<XpertViewActionResult>(this.base(id) + '/action', { actionKey, input: body.input ?? {} })
      .pipe(
        catchError((err: unknown) =>
          throwError(() => (err instanceof HttpErrorResponse && err.status === 409 ? new Error('conflict') : err))
        )
      )
  }
}
