import { HttpClient, HttpErrorResponse } from '@angular/common/http'
import { Injectable, inject } from '@angular/core'
import { catchError, map, tap, throwError } from 'rxjs'
import type { XpertExtensionViewManifest, XpertViewActionResult, XpertViewDataResult } from '@xpert-ai/contracts'
import { API_PREFIX } from '@cloud/app/@core/state'
import { ViewExtensionApiService } from '@cloud/app/@core/services/view-extension-api.service'

import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'

// The route picks the controller. A view key sent by the frame cannot change the caller's scope.
@Injectable()
export class ApplicationViewApi extends ViewExtensionApiService {
  readonly #http = inject(HttpClient)
  readonly #runtime = inject(PluginRuntimeRestartService)

  private base(id: string, mode: string) {
    if (mode === 'system') return API_PREFIX + '/system/setup/apps/view'
    if (mode === 'single') return API_PREFIX + '/plugin-applications/view'
    if (mode === 'organization' || mode === 'discover') {
      return `${API_PREFIX}/organization/application-views/${encodeURIComponent(id)}/${mode === 'discover' ? 'discover' : 'setup'}`
    }
    throw new Error('Unsupported application host')
  }

  private routeMode(hostType: string, viewKey?: string) {
    return hostType === 'organization' && viewKey?.endsWith('__discover') ? 'discover' : hostType
  }

  manifest(id: string, mode = 'organization') {
    return this.#http.get<XpertExtensionViewManifest>(this.base(id, mode) + '/manifest')
  }

  override getRemoteComponentEntry(hostType: string, id: string, viewKey?: string) {
    return this.#http
      .get<{ html: string }>(this.base(id, this.routeMode(hostType, viewKey)) + '/entry')
      .pipe(map((entry) => entry.html))
  }

  override getViewData(hostType: string, id: string, viewKey?: string) {
    return this.#http.get<XpertViewDataResult>(this.base(id, this.routeMode(hostType, viewKey)) + '/data')
  }

  override executeAction(
    hostType: string,
    id: string,
    viewKey: string,
    actionKey: string,
    body: { input?: Record<string, unknown> | null }
  ) {
    return this.#http
      .post<XpertViewActionResult>(this.base(id, this.routeMode(hostType, viewKey)) + '/action', {
        actionKey,
        input: body.input ?? {}
      })
      .pipe(
        tap(({ success, data }) => {
          if (
            hostType === 'system' &&
            actionKey === 'ensure-plugin' &&
            success &&
            typeof body.input?.pluginName === 'string' &&
            data &&
            typeof data === 'object' &&
            'success' in data &&
            data.success === true &&
            'restartRequired' in data &&
            data.restartRequired === true
          ) {
            this.#runtime.markRequired(body.input.pluginName)
          }
        }),
        catchError((err: unknown) =>
          throwError(() => (err instanceof HttpErrorResponse && err.status === 409 ? new Error('conflict') : err))
        )
      )
  }
}
