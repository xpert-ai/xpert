import { computed, signal } from '@angular/core'
import type { ChatKitWorkbenchNavigation } from '@xpert-ai/chatkit-types'
import {
  AGENT_WORKBENCH_SLOT,
  XpertWorkbenchInitialLayoutEnum,
  type WorkbenchAssistantProjectOpenRequest,
  type WorkbenchExtensionViewOpenRequest,
  type XpertExtensionViewManifest
} from '@xpert-ai/contracts'
import { firstValueFrom } from 'rxjs'
import type { ViewExtensionApiService } from '../../../@core/services/view-extension-api.service'
import type { WorkbenchViewLayout } from '../../../@core/types'
import { canRenderViewInChatkit, findResolvedViewByKey } from './conversation-detail/workspace/fixed-views'
import type { BosiWorkbenchViewUrlState } from './bosi-workbench-view-url-state.service'

// ChatKit 0.19's published types predate optional layout notifications.
// Keep the newer source contract compatible at the embedding boundary.
type LayoutAwareNavigation = ChatKitWorkbenchNavigation & {
  view: (NonNullable<ChatKitWorkbenchNavigation['view']> & { layout?: WorkbenchViewLayout }) | null
}

/** ChatKit owns rendering; the host authorizes and persists View navigation. */
export function createChatkitWorkbenchNavigation(options: {
  assistantId: () => string | null
  projectId: () => string | null
  routeKey: () => string
  defaultViewKey: () => string | null
  initialLayout: () => XpertWorkbenchInitialLayoutEnum | null
  isChatkitView: (key: string | null) => boolean
  views: Pick<ViewExtensionApiService, 'getSlotViews'>
  url: Pick<
    BosiWorkbenchViewUrlState,
    'viewKey' | 'viewQuery' | 'viewLayout' | 'projectId' | 'viewClosed' | 'menuRequestId' | 'setViewState'
  >
  selectProject: (projectId: string, view?: WorkbenchExtensionViewOpenRequest) => Promise<boolean> | void
}) {
  let revision = 0
  const layoutReplay = signal(0)
  let resizingView: LayoutAwareNavigation | null = null
  const state = computed<LayoutAwareNavigation>(() => {
    const routedViewKey = options.url.viewKey()
    const viewKey = routedViewKey ?? (options.url.viewClosed() ? null : options.defaultViewKey())
    const maximizeDefault =
      !routedViewKey && options.initialLayout() === XpertWorkbenchInitialLayoutEnum.WorkbenchMaximized
    const layout = maximizeDefault ? 'maximized' : options.url.viewLayout()
    const menuRequest = options.url.menuRequestId()
    const replay = layoutReplay()
    const requestId = replay ? (menuRequest ?? '') + ':layout:' + replay : menuRequest
    return {
      ...(requestId ? { requestId } : {}),
      // Legacy deep links carry a separately scoped Project; never apply that
      // query to the current session before its destination has been authorized.
      projectId: options.url.projectId() ?? options.projectId(),
      view:
        viewKey && options.isChatkitView(viewKey)
          ? {
              viewKey,
              ...options.url.viewQuery(),
              ...(layout ? { layout } : {})
            }
          : null
    }
  })

  // ChatKit 0.19 resets its visible layout when crossing WORKBENCH_NARROW_BREAKPOINT.
  // Only replay a maximized URL if the embedded layout resets it during that resize.
  const observeHost = (host: HTMLElement) => {
    if (typeof ResizeObserver === 'undefined') return () => {}
    let narrow: boolean | undefined
    let frame = 0
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width)
      if (!width) return
      const next = width < 960
      if (narrow !== undefined && next !== narrow && options.url.viewLayout() === 'maximized') {
        resizingView = state()
        cancelAnimationFrame(frame)
        // The iframe measures its own size and reports navigation after painting.
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => {
            resizingView = null
          })
        })
      }
      narrow = next
    })
    observer.observe(host)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      resizingView = null
    }
  }

  const openProject = async (request: WorkbenchAssistantProjectOpenRequest, cancelled = () => false) => {
    const assistantId = options.assistantId()
    if (!assistantId) return false
    const routeKey = options.routeKey()
    const version = ++revision
    let view = request.view
    if (view) {
      const manifests = await firstValueFrom(
        options.views.getSlotViews('agent', assistantId, AGENT_WORKBENCH_SLOT, {
          runtimeScope: { projectId: request.projectId }
        })
      )
      if (
        cancelled() ||
        version !== revision ||
        assistantId !== options.assistantId() ||
        routeKey !== options.routeKey()
      )
        return false
      const manifest = findResolvedViewByKey(
        manifests.filter((item) => item.visible !== false).map((item) => ({ ...item, viewKey: item.key })),
        view.viewKey
      )
      if (!manifest || !canRenderViewInChatkit(manifest.view))
        throw new Error(`ChatKit view '${view.viewKey}' is not available.`)
      view = { ...view, viewKey: manifest.key }
    }
    if (request.projectId === options.projectId()) {
      return view ? options.url.setViewState(view.viewKey, viewQuery(view)) : true
    }
    return options.selectProject(request.projectId, view)
  }

  const openView = async (
    view: WorkbenchExtensionViewOpenRequest,
    // A host command has already resolved the slot in its authorized conversation.
    // Keep this separate from the untrusted View request.
    slot?: { assistantId: string; manifests: readonly XpertExtensionViewManifest[] }
  ) => {
    const version = ++revision
    const assistantId = options.assistantId()
    if (!assistantId || (slot && slot.assistantId !== assistantId)) return false
    const routeKey = options.routeKey()
    const manifests =
      slot?.manifests ??
      (await firstValueFrom(
        options.views.getSlotViews('agent', assistantId, AGENT_WORKBENCH_SLOT, {
          runtimeScope: { projectId: options.projectId() }
        })
      ))
    if (version !== revision || assistantId !== options.assistantId() || routeKey !== options.routeKey()) return false
    const manifest = findResolvedViewByKey(
      manifests.filter((item) => item.visible !== false).map((item) => ({ ...item, viewKey: item.key })),
      view.viewKey
    )
    if (!manifest || !canRenderViewInChatkit(manifest.view))
      throw new Error(`ChatKit view '${view.viewKey}' is not available.`)
    return options.url.setViewState(manifest.key, viewQuery(view))
  }

  const onNavigationChange = async (navigation: LayoutAwareNavigation) => {
    if (navigation.projectId !== options.projectId() || options.url.projectId()) return
    if (navigation.view && !options.isChatkitView(navigation.view.viewKey)) return
    const previous = resizingView
    resizingView = null
    if (
      previous?.view &&
      previous === state() &&
      (!navigation.view || (navigation.view.viewKey === previous.view.viewKey && navigation.view.layout === 'split'))
    ) {
      layoutReplay.update((value) => value + 1)
      return
    }
    revision++
    await options.url.setViewState(
      navigation.view?.viewKey ?? null,
      navigation.view ? viewQuery(navigation.view) : null,
      { closed: !navigation.view, ...(navigation.view?.layout ? { layout: navigation.view.layout } : {}) }
    )
  }
  return { state, openProject, openView, onNavigationChange, observeHost }
}

function viewQuery(view: WorkbenchExtensionViewOpenRequest) {
  return {
    ...(view.selectionId ? { selectionId: view.selectionId } : {}),
    ...(view.parameters ? { parameters: view.parameters } : {})
  }
}
