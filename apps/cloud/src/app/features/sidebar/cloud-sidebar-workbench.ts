import { computed, effect, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import type { Router } from '@angular/router'
import { TranslateService } from '@ngx-translate/core'
import { AGENT_WORKBENCH_SLOT, type XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { catchError, forkJoin, of } from 'rxjs'
import { ViewExtensionApiService } from '../../@core'
import { injectWorkbenchPublication } from '../chat/bosi/conversation-detail/chatkit/views'
import { BosiActiveThread, bosiConversationScope, bosiScopedThreadId } from '../chat/bosi/bosi-conversation-scope'
import { WORKBENCH_PROJECT_RETURN, WORKBENCH_VIEW_MENU_CLICK } from '../chat/bosi/bosi-workbench-view-url-state.service'
import {
  ASSISTANT_SETTINGS_VIEW,
  EMPTY_ASSISTANT_MENU_STATE,
  assistantMenuItems,
  type AssistantMenuState
} from './cloud-sidebar-assistant-content'
import {
  type AssistantXpertLike,
  getAssistantRouteId,
  isAssistantRouteActive,
  normalizeChatPath
} from './cloud-sidebar-assistants.utils'

type MenuTarget = {
  assistantId: string
  projectId: string | null
  pending?: boolean
}

export function workbenchTarget(
  url: string,
  assistant: AssistantXpertLike,
  bosi: boolean,
  thread: ReturnType<BosiActiveThread['current']>
): MenuTarget | null {
  const assistantId = assistant.id
  if (!assistantId) return null
  const root = { assistantId, projectId: null }
  if (bosi) {
    const scope = bosiConversationScope(url)
    const threadId = scope && bosiScopedThreadId(url, scope)
    if (!threadId) return root
    if (thread?.assistantId !== assistantId || thread.threadId !== threadId) return { ...root, pending: true }
    return { assistantId, projectId: thread.projectId }
  }
  if (!isAssistantRouteActive(url, assistant)) return root
  const project = normalizeChatPath(url).match(/^\/chat\/x\/[^/]+\/p\/([^/]+)\/c(?:\/|$)/)
  if (!project) return root
  try {
    return { assistantId, projectId: decodeURIComponent(project[1]) }
  } catch {
    return null
  }
}

export function openAssistantView(
  router: Router,
  assistant: AssistantXpertLike,
  bosi: boolean,
  viewKey: string,
  projectId: string | null,
  section?: 'sharing'
) {
  const active = bosi ? !!bosiConversationScope(router.url) : isAssistantRouteActive(router.url, assistant)
  const sharing = viewKey === ASSISTANT_SETTINGS_VIEW && section === 'sharing'
  const rootOnly = viewKey === ASSISTANT_SETTINGS_VIEW && !!projectId && !sharing
  const stay = active && !rootOnly
  const path = bosi ? ['/chat/bosi/c'] : ['/chat/x', getAssistantRouteId(assistant), 'c']
  const queryParams = {
    view: viewKey,
    viewLayout: 'maximized',
    // A repeated shortcut must target the section even when the same settings tab is mounted.
    ...(sharing
      ? { viewSelection: section, viewParameters: JSON.stringify({ section, sectionRequest: Date.now() }) }
      : {})
  }
  return router.navigate(stay ? [] : path, {
    info: WORKBENCH_VIEW_MENU_CLICK,
    onSameUrlNavigation: 'reload',
    ...(active && rootOnly ? { state: { [WORKBENCH_PROJECT_RETURN]: viewKey } } : {}),
    ...(stay
      ? {
          queryParamsHandling: 'merge' as const,
          queryParams: { viewProject: null, viewSelection: null, viewParameters: null, ...queryParams }
        }
      : { queryParams })
  })
}

type MenuResults = {
  target: MenuTarget
  root: XpertExtensionViewManifest[] | null
  project: XpertExtensionViewManifest[] | null
}

/** Only the latest panel target may offer actions, even while the next request is pending. */
export function injectWorkbenchMenu(options: {
  assistant: () => AssistantXpertLike | null
  bosi: boolean
  url: () => string
  permissions: () => unknown
}) {
  const api = inject(ViewExtensionApiService, { optional: true })
  const activeThread = inject(BosiActiveThread)
  const published = injectWorkbenchPublication(() => options.assistant()?.id)
  const translate = inject(TranslateService)
  const language = toSignal(translate.onLangChange)
  const reload = signal(0)
  const results = signal<MenuResults | null>(null)
  const target = computed(() => {
    const assistant = options.assistant()
    if (!assistant) return null
    reload()
    options.permissions()
    published()
    return workbenchTarget(options.url(), assistant, options.bosi, options.bosi ? activeThread.current() : null)
  })
  effect((onCleanup) => {
    const current = target()
    results.set(null)
    if (!api || !current || current.pending) return
    const { assistantId, projectId } = current
    const root = api.getSlotViews('agent', assistantId, AGENT_WORKBENCH_SLOT).pipe(catchError(() => of(null)))
    const project = projectId
      ? api
          .getSlotViews('agent', assistantId, AGENT_WORKBENCH_SLOT, { runtimeScope: { projectId } })
          .pipe(catchError(() => of(null)))
      : of(null)
    const subscription = forkJoin({ root, project }).subscribe((response) =>
      results.set({ target: current, ...response })
    )
    onCleanup(() => subscription.unsubscribe())
  })
  const state = computed<AssistantMenuState>(() => {
    const current = target()
    if (!current || !api) return EMPTY_ASSISTANT_MENU_STATE
    const value = results()
    if (current !== value?.target) return { loading: true, items: [], error: false }
    const { root, project } = value
    return {
      loading: false,
      error: !root || (!!current.projectId && !project),
      // Failed project discovery must never expose the assistant's own file volume.
      items: assistantMenuItems(
        root ?? [],
        current.projectId ? (project ?? []) : null,
        language()?.lang || translate.currentLang || 'zh-Hans'
      )
    }
  })
  return { state, target, retry: () => reload.update((n) => n + 1) }
}
