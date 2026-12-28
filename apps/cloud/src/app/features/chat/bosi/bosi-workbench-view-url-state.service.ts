import { Injectable, InjectionToken, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { NavigationEnd, Router, UrlTree } from '@angular/router'
import type { XpertViewQuery } from '@xpert-ai/contracts'
import { filter } from 'rxjs'
import type { WorkbenchViewLayout } from '../../../@core/types'

export const BOSI_WORKBENCH_VIEW_QUERY_PARAM = 'view'
export const BOSI_WORKBENCH_VIEW_LAYOUT_QUERY_PARAM = 'viewLayout'
/** Selected business record within the active extension view. */
export const BOSI_WORKBENCH_VIEW_SELECTION_QUERY_PARAM = 'viewSelection'
/** JSON-encoded, typed extension-view parameters used for refresh recovery. */
export const BOSI_WORKBENCH_VIEW_PARAMETERS_QUERY_PARAM = 'viewParameters'
export const BOSI_WORKBENCH_VIEW_PROJECT_QUERY_PARAM = 'viewProject'
export const BOSI_WORKBENCH_ROUTE_ACTIVE = new InjectionToken<() => boolean>('Bosi workbench route active')
export const WORKBENCH_VIEW_MENU_CLICK = Symbol('Workbench view menu click')
export const WORKBENCH_PROJECT_RETURN = 'workbenchProjectReturn'

@Injectable({ providedIn: 'root' })
export class BosiWorkbenchViewUrlState {
  readonly #router = inject(Router)
  readonly #routeActive = inject(BOSI_WORKBENCH_ROUTE_ACTIVE, { optional: true }) ?? (() => true)
  readonly #viewClosed = signal(
    this.#router.parseUrl(this.#router.url).queryParams[BOSI_WORKBENCH_VIEW_QUERY_PARAM] === ''
  )
  readonly #viewKey = signal(readWorkbenchViewKey(this.#router, this.#router.url))
  readonly #viewLayout = signal(readWorkbenchViewLayout(this.#router, this.#router.url))
  readonly #viewQuery = signal(readWorkbenchViewQuery(this.#router, this.#router.url))
  readonly #projectId = signal(readWorkbenchViewProject(this.#router, this.#router.url))
  readonly #menuRequestId = signal<string | undefined>(undefined)
  #pendingViewKey: string | null | undefined
  #navigationVersion = 0

  /** An explicit empty view parameter preserves a user dismissal across refresh/history. */
  readonly viewClosed = this.#viewClosed.asReadonly()
  readonly viewKey = this.#viewKey.asReadonly()
  readonly viewLayout = this.#viewLayout.asReadonly()
  /** Selection and parameters associated with the active extension view. */
  readonly viewQuery = this.#viewQuery.asReadonly()
  readonly projectId = this.#projectId.asReadonly()
  readonly menuRequestId = this.#menuRequestId.asReadonly()

  constructor() {
    this.#router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe((event) => {
        if (!this.#routeActive()) return
        if (this.#router.currentNavigation()?.extras.info === WORKBENCH_VIEW_MENU_CLICK) {
          this.#menuRequestId.set(String(event.id))
        }
        this.#pendingViewKey = undefined
        this.#viewClosed.set(
          this.#router.parseUrl(this.#router.url).queryParams[BOSI_WORKBENCH_VIEW_QUERY_PARAM] === ''
        )
        this.#viewKey.set(readWorkbenchViewKey(this.#router, this.#router.url))
        this.#viewLayout.set(readWorkbenchViewLayout(this.#router, this.#router.url))
        this.#viewQuery.set(readWorkbenchViewQuery(this.#router, this.#router.url))
        this.#projectId.set(readWorkbenchViewProject(this.#router, this.#router.url))
      })
  }

  setViewKey(viewKey: string | null, options: { replaceUrl?: boolean } = {}) {
    const normalizedViewKey = normalizeWorkbenchViewKey(viewKey)
    return this.setViewState(
      normalizedViewKey,
      normalizedViewKey && normalizedViewKey === this.#viewKey() ? this.#viewQuery() : null,
      options
    )
  }

  /** Atomically persists the active view and its selection/query state in the URL. */
  setViewState(
    viewKey: string | null,
    query: XpertViewQuery | null,
    options: {
      replaceUrl?: boolean
      projectId?: string
      closed?: boolean
      layout?: WorkbenchViewLayout
      menu?: boolean
    } = {}
  ) {
    if (!this.#routeActive()) return Promise.resolve(false)
    const normalizedViewKey = normalizeWorkbenchViewKey(viewKey)
    const normalizedQuery = normalizedViewKey ? normalizeWorkbenchViewQuery(query) : null
    const currentTree = this.#router.parseUrl(this.#router.url)
    const currentViewKey = normalizeQueryParamValue(currentTree.queryParams[BOSI_WORKBENCH_VIEW_QUERY_PARAM])
    // A project cannot host assistant settings. Only an explicit menu transition
    // may return to its original task when the last settings tab is dismissed.
    if (options.closed && !normalizedViewKey && currentViewKey) {
      const navigation = this.#router.lastSuccessfulNavigation?.()
      const previous = navigation?.previousNavigation?.finalUrl
      if (
        previous &&
        navigation.extras.info === WORKBENCH_VIEW_MENU_CLICK &&
        navigation.extras.state?.[WORKBENCH_PROJECT_RETURN] === currentViewKey
      ) {
        return this.#router.navigateByUrl(previous, { replaceUrl: true })
      }
    }
    const currentQuery = readWorkbenchViewQueryFromTree(currentTree)
    const layout = normalizedViewKey ? (options.layout ?? this.#viewLayout()) : null
    const currentLayout = readWorkbenchViewLayout(this.#router, this.#router.url)
    const projectId = normalizedViewKey ? options.projectId?.trim() || null : null
    const currentProjectId = normalizeQueryParamValue(currentTree.queryParams[BOSI_WORKBENCH_VIEW_PROJECT_QUERY_PARAM])

    if (
      !options.menu &&
      this.#viewClosed() === Boolean(options.closed && !normalizedViewKey) &&
      this.#viewKey() === normalizedViewKey &&
      (currentViewKey === normalizedViewKey || this.#pendingViewKey === normalizedViewKey) &&
      equalWorkbenchViewQuery(currentQuery, normalizedQuery) &&
      currentLayout === layout &&
      currentProjectId === projectId
    ) {
      return Promise.resolve(true)
    }

    const queryParams = { ...currentTree.queryParams }
    if (layout) queryParams[BOSI_WORKBENCH_VIEW_LAYOUT_QUERY_PARAM] = layout
    else delete queryParams[BOSI_WORKBENCH_VIEW_LAYOUT_QUERY_PARAM]
    if (projectId) queryParams[BOSI_WORKBENCH_VIEW_PROJECT_QUERY_PARAM] = projectId
    else delete queryParams[BOSI_WORKBENCH_VIEW_PROJECT_QUERY_PARAM]
    if (normalizedViewKey) {
      queryParams[BOSI_WORKBENCH_VIEW_QUERY_PARAM] = normalizedViewKey
    } else if (options.closed) {
      queryParams[BOSI_WORKBENCH_VIEW_QUERY_PARAM] = ''
    } else {
      delete queryParams[BOSI_WORKBENCH_VIEW_QUERY_PARAM]
    }
    if (normalizedQuery?.selectionId) {
      queryParams[BOSI_WORKBENCH_VIEW_SELECTION_QUERY_PARAM] = normalizedQuery.selectionId
    } else {
      delete queryParams[BOSI_WORKBENCH_VIEW_SELECTION_QUERY_PARAM]
    }
    if (normalizedQuery?.parameters && Object.keys(normalizedQuery.parameters).length > 0) {
      queryParams[BOSI_WORKBENCH_VIEW_PARAMETERS_QUERY_PARAM] = JSON.stringify(normalizedQuery.parameters)
    } else {
      delete queryParams[BOSI_WORKBENCH_VIEW_PARAMETERS_QUERY_PARAM]
    }

    const target = new UrlTree(currentTree.root, queryParams, currentTree.fragment)
    if (options.menu) {
      // A repeated menu click must focus its tab. Only publish it once the router accepts the change.
      return this.#router.navigateByUrl(target, { info: WORKBENCH_VIEW_MENU_CLICK, onSameUrlNavigation: 'reload' })
    }
    const navigationVersion = ++this.#navigationVersion
    this.#pendingViewKey = normalizedViewKey
    this.#viewClosed.set(Boolean(options.closed && !normalizedViewKey))
    this.#viewKey.set(normalizedViewKey)
    this.#viewLayout.set(layout)
    this.#viewQuery.set(normalizedQuery)
    this.#projectId.set(projectId)

    return this.#router
      .navigateByUrl(target, {
        replaceUrl: options.replaceUrl ?? false
      })
      .finally(() => {
        if (navigationVersion !== this.#navigationVersion || !this.#routeActive()) {
          return
        }

        this.#pendingViewKey = undefined
        this.#viewClosed.set(
          this.#router.parseUrl(this.#router.url).queryParams[BOSI_WORKBENCH_VIEW_QUERY_PARAM] === ''
        )
        this.#viewKey.set(readWorkbenchViewKey(this.#router, this.#router.url))
        this.#viewLayout.set(readWorkbenchViewLayout(this.#router, this.#router.url))
        this.#viewQuery.set(readWorkbenchViewQuery(this.#router, this.#router.url))
        this.#projectId.set(readWorkbenchViewProject(this.#router, this.#router.url))
      })
  }
}

function readWorkbenchViewProject(router: Router, url: string) {
  return normalizeQueryParamValue(router.parseUrl(url).queryParams[BOSI_WORKBENCH_VIEW_PROJECT_QUERY_PARAM])
}

function readWorkbenchViewLayout(router: Router, url: string): WorkbenchViewLayout | null {
  if (!readWorkbenchViewKey(router, url)) return null
  const value = router.parseUrl(url).queryParams[BOSI_WORKBENCH_VIEW_LAYOUT_QUERY_PARAM]
  return value === 'maximized' || value === 'split' ? value : null
}

function readWorkbenchViewKey(router: Router, url: string) {
  return normalizeQueryParamValue(router.parseUrl(url).queryParams[BOSI_WORKBENCH_VIEW_QUERY_PARAM])
}

/** Read the extension-view query state from a router URL. */
function readWorkbenchViewQuery(router: Router, url: string) {
  return readWorkbenchViewQueryFromTree(router.parseUrl(url))
}

/** Decode normalized selection and parameter state from a parsed URL tree. */
function readWorkbenchViewQueryFromTree(tree: UrlTree): XpertViewQuery | null {
  const selectionId = normalizeQueryParamValue(tree.queryParams[BOSI_WORKBENCH_VIEW_SELECTION_QUERY_PARAM])
  const parameters = parseParameters(tree.queryParams[BOSI_WORKBENCH_VIEW_PARAMETERS_QUERY_PARAM])
  return normalizeWorkbenchViewQuery({ ...(selectionId ? { selectionId } : {}), ...(parameters ? { parameters } : {}) })
}

/** Parse only object-shaped JSON; malformed or array values are ignored at the URL boundary. */
function parseParameters(value: unknown): XpertViewQuery['parameters'] | null {
  const text = Array.isArray(value) ? value[0] : value
  if (typeof text !== 'string' || !text.trim()) return null
  try {
    const parsed = JSON.parse(text) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as XpertViewQuery['parameters']
  } catch {
    return null
  }
}

/** Collapse empty view state to null so URL equality remains deterministic. */
function normalizeWorkbenchViewQuery(query: XpertViewQuery | null | undefined): XpertViewQuery | null {
  const selectionId = query?.selectionId?.trim()
  const parameters = query?.parameters && Object.keys(query.parameters).length > 0 ? query.parameters : undefined
  return selectionId || parameters
    ? { ...(selectionId ? { selectionId } : {}), ...(parameters ? { parameters } : {}) }
    : null
}

/** View queries contain JSON-safe scalars, so stable construction order is sufficient here. */
function equalWorkbenchViewQuery(left: XpertViewQuery | null, right: XpertViewQuery | null) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function normalizeQueryParamValue(value: unknown) {
  return normalizeWorkbenchViewKey(Array.isArray(value) ? value[0] : typeof value === 'string' ? value : null)
}

function normalizeWorkbenchViewKey(value: string | null | undefined) {
  return value?.trim() || null
}
