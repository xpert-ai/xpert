import { DestroyRef, Injectable, inject } from '@angular/core'
import { Router } from '@angular/router'
import type { WorkbenchExtensionViewOpenRequest } from '@xpert-ai/contracts'
import {
  BOSI_WORKBENCH_ROUTE_ACTIVE,
  BosiWorkbenchViewUrlState,
  WORKBENCH_VIEW_MENU_CLICK,
  type WorkbenchViewLayout
} from '../../features/chat/bosi/bosi-workbench-view-url-state.service'
import type { WorkbenchChatFacade } from '../../features/chat/workbench-chat/workbench-chat.facade'

type WorkbenchHost = {
  active: () => boolean
  assistantId: () => string | null
  projectId: () => string | null | undefined
  url: Pick<BosiWorkbenchViewUrlState, 'setViewState'>
}

/** The mounted pane knows the resolved Assistant ID even when its route uses a slug or Bosi alias. */
@Injectable({ providedIn: 'root' })
export class WorkbenchViewNavigation {
  private readonly router = inject(Router)
  private readonly hosts = new Set<WorkbenchHost>()

  register(host: WorkbenchHost) {
    this.hosts.add(host)
    return () => this.hosts.delete(host)
  }

  /** Only a missing match permits routing elsewhere. A cancelled in-place navigation stays cancelled. */
  openHere(
    assistantId: string | undefined,
    view: WorkbenchExtensionViewOpenRequest,
    options: { projectId?: string | null; layout?: WorkbenchViewLayout } = {}
  ) {
    if (!assistantId) return null
    for (const host of this.hosts) {
      if (!host.active() || host.assistantId() !== assistantId) continue
      // An omitted Project follows the active thread. Explicit null requires the Assistant root.
      if (options.projectId !== undefined && options.projectId !== host.projectId()) continue
      const { viewKey, ...query } = view
      return host.url.setViewState(viewKey, query, { menu: true, layout: options.layout })
    }
    return null
  }

  openMenu(
    assistantId: string | undefined,
    view: WorkbenchExtensionViewOpenRequest,
    destination: string[],
    scope: 'current' | 'root' = 'current'
  ) {
    const projectId = scope === 'root' ? null : undefined
    return (
      this.openHere(assistantId, view, { projectId, layout: 'maximized' }) ??
      this.router.navigate(destination, {
        info: WORKBENCH_VIEW_MENU_CLICK,
        onSameUrlNavigation: 'reload',
        queryParams: {
          view: view.viewKey,
          viewLayout: 'maximized',
          ...(view.selectionId ? { viewSelection: view.selectionId } : {}),
          ...(view.parameters ? { viewParameters: JSON.stringify(view.parameters) } : {})
        }
      })
    )
  }
}

/** Bosi keeps two panes alive. Read the active pane at click time and release it with its component. */
export function injectWorkbenchViewHost(facade: WorkbenchChatFacade, projectId: WorkbenchHost['projectId']) {
  const active = inject(BOSI_WORKBENCH_ROUTE_ACTIVE, { optional: true })
  const unregister = inject(WorkbenchViewNavigation).register({
    active: () => (!active || active()) && !facade.group?.() && facade.viewState() === 'ready',
    assistantId: facade.assistantId,
    projectId: () => {
      // Bosi learns a thread's Project from history. Pending history is not an Assistant-root scope.
      const thread = facade.threadId()
      if (!facade.projectId && thread && facade.activeConversation()?.threadId !== thread) return undefined
      return projectId()
    },
    url: inject(BosiWorkbenchViewUrlState)
  })
  inject(DestroyRef).onDestroy(unregister)
}
