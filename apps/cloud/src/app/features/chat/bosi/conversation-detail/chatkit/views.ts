import { effect, inject, signal } from '@angular/core'
import { AGENT_WORKBENCH_SLOT, type XpertViewRuntimeScopeInput, type XpertViewSchema } from '@xpert-ai/contracts'
import { toSignal } from '@angular/core/rxjs-interop'
import { filter } from 'rxjs'
import { Store, ViewExtensionApiService } from '../../../../../@core'
import { XpertPublicationService } from '../../../../../@core/services/xpert-publication.service'
import { canRenderViewInChatkit } from '../workspace/fixed-views'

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
  const views = signal<{ viewKey: string; view: XpertViewSchema }[]>([])
  const published = injectWorkbenchPublication(options.hostId)
  const permissions = toSignal(inject(Store).userRolePermissions$)
  effect((onCleanup) => {
    const hostId = options.hostId()
    const runtimeScope = options.scope()
    published()
    permissions()
    views.set([])
    if (!hostId) return
    const subscription = api.getSlotViews('agent', hostId, AGENT_WORKBENCH_SLOT, { runtimeScope }).subscribe({
      next: (manifests) =>
        views.set(
          manifests
            .filter((manifest) => manifest.visible !== false && canRenderViewInChatkit(manifest.view))
            .map((manifest) => ({ viewKey: manifest.key, view: manifest.view }))
        ),
      error: () => views.set([])
    })
    onCleanup(() => subscription.unsubscribe())
  })
  return views.asReadonly()
}
