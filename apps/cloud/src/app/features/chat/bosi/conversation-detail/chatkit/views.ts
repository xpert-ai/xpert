import { computed, effect, inject, linkedSignal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { AGENT_WORKBENCH_SLOT, type XpertViewRuntimeScopeInput, type XpertViewSchema } from '@xpert-ai/contracts'
import { isEqual } from 'lodash-es'
import { catchError, filter, of } from 'rxjs'
import { Store, ViewExtensionApiService } from '../../../../../@core'
import { XpertPublicationService } from '../../../../../@core/services/xpert-publication.service'
import { canRenderViewInChatkit } from '../workspace/fixed-views'

/** Focus hydration can replace and reorder permission records without changing access. */
export function injectWorkbenchPermissions() {
  const permissions = toSignal(inject(Store).userRolePermissions$)
  return computed(
    () => {
      const enabled = permissions()
        ?.filter((item) => item.enabled)
        .map((item) => item.permission)
      return [...new Set(enabled)].sort()
    },
    { equal: isEqual }
  )
}

export function injectWorkbenchPublication(hostId: () => string | null | undefined) {
  const store = inject(Store)
  return toSignal(
    inject(XpertPublicationService).changes$.pipe(
      filter((change) => change.assistantId === hostId() && change.organizationId === (store.organizationId ?? null))
    )
  )
}

/** Resolve navigation only from the current authorized scope, never a previous Project's manifests. */
export function injectChatkitWorkbenchViews(options: {
  hostId: () => string | null
  scope: () => XpertViewRuntimeScopeInput
}) {
  const api = inject(ViewExtensionApiService)
  const store = inject(Store)
  const user = toSignal(store.user$)
  const organizationId = toSignal(store.selectOrganizationId())
  const published = injectWorkbenchPublication(options.hostId)
  const permissions = injectWorkbenchPermissions()
  const target = computed(
    () => ({
      hostId: options.hostId(),
      runtimeScope: options.scope(),
      userId: user()?.id,
      tenantId: user()?.tenantId ?? user()?.tenant?.id,
      organizationId: organizationId()
    }),
    { equal: isEqual }
  )
  // An empty list closes the active ChatKit view. Reset only when leaving its scope.
  const views = linkedSignal({
    source: target,
    computation: (): { viewKey: string; view: XpertViewSchema }[] => []
  })
  effect((onCleanup) => {
    const current = target()
    const { hostId, runtimeScope } = current
    if (!hostId) return
    published()
    permissions()
    const subscription = api
      .getSlotViews('agent', hostId, AGENT_WORKBENCH_SLOT, { runtimeScope })
      .pipe(catchError(() => of([])))
      .subscribe((manifests) => {
        if (current !== target()) return
        views.set(
          manifests
            .filter((manifest) => manifest.visible !== false && canRenderViewInChatkit(manifest.view))
            .map((manifest) => ({ viewKey: manifest.key, view: manifest.view }))
        )
      })
    onCleanup(() => subscription.unsubscribe())
  })
  return views.asReadonly()
}
