import { Injectable, Injector, inject, signal } from '@angular/core'
import {
  AGENT_WORKBENCH_SLOT,
  AssistantBindingScope,
  AssistantCode,
  type IXpert,
  type TAvatar,
  type WorkbenchExtensionViewOpenRequest,
  type XpertViewRuntimeScopeInput,
  type XpertViewScalar
} from '@xpert-ai/contracts'
import { Router } from '@angular/router'
import {
  firstValueFrom,
  catchError,
  distinctUntilChanged,
  fromEvent,
  map,
  filter,
  of,
  repeat,
  defer,
  startWith,
  Subject,
  switchMap,
  tap,
  timeout,
  timer
} from 'rxjs'
import { z } from 'zod/v3'
import { PluginApplicationService } from './plugin-application.service'
import { AssistantBindingService } from './assistant-binding.service'
import { ViewExtensionApiService } from './view-extension-api.service'
import { WorkbenchViewNavigation } from './workbench-view-navigation.service'

export const ACTIVITY_VIEW_KEY = 'platform.activity-center__runs'

export const ANALYTICS_PROVIDER = 'execution_observability.analytics'
export const ANALYTICS_VIEW_KEY = ANALYTICS_PROVIDER + '__timeline'
const analyticsPlugin = '@xpert-ai/plugin-execution-observability'
const analyticsApp = 'execution-observability'
const setupTarget = z.object({ setup: z.literal(true) }).strict()
const intent = z.union([
  z.object({ action: z.literal('setup') }).strict(),
  z.object({ action: z.literal('available') }).strict(),
  z.object({ action: z.literal('open'), executionId: z.string().uuid().optional() }).strict()
])
const analyticsTarget = z.object({
  host: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => !/[/?#\\]/.test(value) && value !== '.' && value !== '..'),
  viewKey: z.literal(ANALYTICS_VIEW_KEY)
})
const activityNode = z.object({ observation: z.object({ id: z.string().uuid() }).optional() })
const activityItems = z.array(activityNode.extend({ children: z.array(activityNode) }))
const personalResult = z.discriminatedUnion('global', [
  z.object({ global: z.literal(true), bosi: z.string(), items: activityItems }),
  z.object({ global: z.literal(false), host: z.object({ id: z.string() }), items: activityItems })
])

type ActivityWorkbench = {
  slug?: string | null
  hasCenter: boolean
  openView: (view: WorkbenchExtensionViewOpenRequest) => Promise<boolean>
}

// The personal Bosi tab and the drawer must use the same authenticated Cloud View request.
// Never forward an arbitrary host, view, scope, action or credentials from the iframe.
const personalQuery = z
  .object({
    page: z.number().int().positive().optional(),
    search: z.string().max(160).optional(),
    selectionId: z.string().max(200).optional(),
    parameters: z.union([
      z
        .object({
          mode: z.enum(['current', 'history']),
          scope: z.literal('mine'),
          filter: z.string().max(40),
          role: z.literal('all')
        })
        .strict(),
      z
        .object({
          operation: z.literal('evidence'),
          mode: z.enum(['current', 'history']),
          after: z.number().int().nonnegative()
        })
        .strict()
    ])
  })
  .strict()

const badgeSchema = z.object({
  global: z.literal(true),
  bosi: z.string(),
  active: z.number(),
  attention: z.number(),
  counts: z.record(z.number()),
  incomplete: z.array(z.string())
})

type Badges = z.output<typeof badgeSchema>
const participant = z.object({ id: z.string() })
const personalGroups = z.object({
  global: z.literal(true),
  host: participant,
  items: z.array(z.object({ assistant: participant.optional(), executor: participant.optional() }))
})
const badgeInterval = 30000
// Let a visible list finish its 30s refresh before issuing a standalone request.
const listGrace = 5000
function sameBadges(left: Badges | null, right: Badges | null) {
  if (!left || !right) return left === right
  return (
    left.bosi === right.bosi &&
    left.active === right.active &&
    left.attention === right.attention &&
    left.incomplete.join(',') === right.incomplete.join(',') &&
    Object.keys(left.counts).length === Object.keys(right.counts).length &&
    Object.entries(left.counts).every(([key, count]) => count === right.counts[key])
  )
}

@Injectable({ providedIn: 'root' })
export class ActivityCenterService {
  private readonly injector = inject(Injector)
  readonly badges = signal<Badges | null>(null, { equal: sameBadges })
  private readonly snapshots = new Subject<Badges>()
  private portraits?: { host: string; images: Map<string, TAvatar> }

  // Reuse the current sidebar catalog. Never send the full catalog or animated appearance to the iframe.
  bindPortraits(host: string, assistants: readonly Pick<IXpert, 'id' | 'avatar'>[]) {
    const images = new Map<string, TAvatar>()
    for (const { id, avatar } of assistants) {
      if (!id || !avatar) continue
      const { url, emoji, background } = avatar
      if (url || emoji) images.set(id, { url, emoji, background })
    }
    this.portraits = { host, images }
    return () => {
      if (this.portraits?.images === images) this.portraits = undefined
    }
  }

  async readPersonal(host: string, scope: XpertViewRuntimeScopeInput, payload: unknown) {
    if (this.badges()?.bosi !== host) return { success: false, code: 'unsupported' }
    const query = personalQuery.safeParse(payload)
    if (!query.success) return { success: false, code: 'invalid' }
    const result = await firstValueFrom(
      this.injector.get(ViewExtensionApiService).getViewData('agent', host, ACTIVITY_VIEW_KEY, query.data, scope)
    )
    if (this.badges()?.bosi !== host) return { success: false, code: 'stale_context' }
    // Current personal results already carry unfiltered badge counts from the authorized host.
    if ('mode' in query.data.parameters && query.data.parameters.mode === 'current' && !query.data.selectionId) {
      const current = badgeSchema.safeParse(result.item)
      if (current.success && current.data.bosi === host) this.snapshots.next(current.data)
    }
    if (this.portraits?.host === host && 'scope' in query.data.parameters && result.item) {
      const page = personalGroups.safeParse(result.item)
      if (page.success && page.data.host.id === host && typeof result.item === 'object') {
        const avatars = new Map<string, TAvatar>()
        for (const item of page.data.items) {
          const id = (item.assistant ?? item.executor)?.id
          const avatar = id && this.portraits.images.get(id)
          if (id && avatar) avatars.set(id, avatar)
        }
        if (avatars.size) {
          return { success: true, data: { ...result, item: { ...result.item, avatars: Object.fromEntries(avatars) } } }
        }
      }
    }
    return { success: true, data: result }
  }
  // Cross-Assistant hops never accept a URL, host, query or organization from the iframe.
  // Only the destination reauthorizes its data. The source receives no record or target metadata.
  async link(
    from: 'activity' | 'analytics',
    host: string,
    scope: XpertViewRuntimeScopeInput,
    payload: unknown,
    current: () => boolean,
    workbench?: ActivityWorkbench
  ) {
    const parsed = intent.safeParse(payload)
    if (!parsed.success) return { success: false, code: 'invalid' }
    const views = this.injector.get(ViewExtensionApiService)
    const router = this.injector.get(Router)
    const url = router.url
    const valid = () => current() && router.url === url
    const denied = { success: false, code: 'unavailable' }
    try {
      if (from === 'activity') {
        const target = await firstValueFrom(
          views.getViewData('agent', host, ACTIVITY_VIEW_KEY, { parameters: { operation: 'analytics' } }, scope)
        )
        if (!valid()) return denied
        if (setupTarget.safeParse(target.item).success && parsed.data.action !== 'open') {
          const { status } = await firstValueFrom(
            this.injector.get(PluginApplicationService).getDetail(analyticsPlugin, analyticsApp, 'organization')
          )
          if (!valid() || status.initializationAccess !== 'allowed' || status.status !== 'not_installed') return denied
          if (parsed.data.action === 'available') return { success: true, data: 'setup' }
          return {
            success: await router.navigate(['/explore/apps', analyticsApp], {
              queryParams: { plugin: analyticsPlugin }
            })
          }
        }
        if (parsed.data.action === 'setup') return denied
        const link = analyticsTarget.safeParse(target.item)
        if (!link.success) return denied
        if (parsed.data.action === 'available') return { success: true }
        const id = parsed.data.executionId
        // The target comes from the server as a slug or id. Bosi also has a
        // generic Assistant address, but changing to it would replace ChatKit.
        const view = {
          viewKey: link.data.viewKey,
          ...(id ? { selectionId: id, parameters: { following: false } } : {})
        }
        if (link.data.host === host || link.data.host === workbench?.slug) {
          if (!workbench) return denied
          return { success: await workbench.openView(view) }
        }
        return {
          success: await this.injector
            .get(WorkbenchViewNavigation)
            .openMenu(link.data.host, view, ['/chat/x', link.data.host, 'c'])
        }
      }
      if (parsed.data.action === 'setup') return denied
      if (!valid()) return denied
      const id = parsed.data.action === 'open' ? parsed.data.executionId : undefined
      if (workbench?.hasCenter) {
        if (parsed.data.action === 'available') return { success: true }
        if (!id) return { success: await workbench.openView({ viewKey: ACTIVITY_VIEW_KEY }) }
        const view = await this.locateExecution(views, host, id, valid, scope)
        if (!valid()) return denied
        if (view) return { success: await workbench.openView(view) }
      }
      // A restored analytics tab may initialize before the first sidebar snapshot arrives.
      const initial = this.badges()?.bosi
      const bosi = initial ?? (await this.resolveBosi(views))
      if (!bosi || (workbench && bosi === host)) return denied
      const active = () => valid() && (this.badges()?.bosi ?? (initial ? undefined : bosi)) === bosi
      if (parsed.data.action === 'available') return { success: active() }
      if (!id) return { success: active() && (await this.open()) }
      const view = await this.locateExecution(views, bosi, id, active)
      return view && active() ? { success: await this.open(view.selectionId, view.parameters) } : denied
    } catch {
      return denied
    }
  }

  private async locateExecution(
    views: ViewExtensionApiService,
    host: string,
    id: string,
    current: () => boolean,
    scope?: XpertViewRuntimeScopeInput
  ) {
    const selectionId = 'execution/' + id
    for (const mode of ['history', 'current']) {
      if (!current()) return
      const result = await firstValueFrom(
        views.getViewData('agent', host, ACTIVITY_VIEW_KEY, { selectionId, parameters: { mode, scope: 'mine' } }, scope)
      )
      if (!current()) return
      const page = personalResult.parse(result.item)
      if (page.global === true ? page.bosi !== host : !scope || page.host.id !== host) return
      if (page.items.some((item) => [item, ...item.children].some((n) => n.observation?.id === id))) {
        return {
          viewKey: ACTIVITY_VIEW_KEY,
          selectionId,
          parameters: { history: mode === 'history', scope: 'mine', role: 'all', filter: 'all', q: '' }
        }
      }
    }
  }

  private async resolveBosi(views: ViewExtensionApiService) {
    const binding = await firstValueFrom(
      this.injector.get(AssistantBindingService).get(AssistantCode.BOSI, AssistantBindingScope.USER)
    )
    if (!binding?.assistantId || binding.enabled === false) return undefined
    const manifests = await firstValueFrom(views.getSlotViews('agent', binding.assistantId, AGENT_WORKBENCH_SLOT))
    return manifests.some(
      (view) =>
        view.key === ACTIVITY_VIEW_KEY &&
        view.visible !== false &&
        view.source.provider === 'platform.activity-center' &&
        !view.source.plugin
    )
      ? binding.assistantId
      : undefined
  }

  watch(host: string) {
    const views = this.injector.get(ViewExtensionApiService)
    // Older servers do not publish this view. Discovery avoids an unsupported read on every tick.
    let discovered = false
    const read = () => views.getViewData('agent', host, ACTIVITY_VIEW_KEY, { parameters: { mode: 'badges' } })
    const available = () =>
      discovered
        ? read()
        : views.getSlotViews('agent', host, AGENT_WORKBENCH_SLOT).pipe(
            switchMap((manifests) => {
              discovered = manifests.some((m) => m.key === ACTIVITY_VIEW_KEY && m.visible !== false)
              return discovered ? read() : of(null)
            })
          )
    let due = 0
    const next = () => timer(Math.max(0, due - Date.now()))
    const poll = () =>
      defer(next).pipe(
        switchMap(() =>
          available().pipe(
            timeout(20000),
            map((result) => {
              const reply = badgeSchema.safeParse(result?.item)
              return reply.success && reply.data.bosi === host ? reply.data : null
            }),
            catchError(() => {
              discovered = false
              return of(null)
            }),
            tap((result) => {
              due = Date.now() + (result ? badgeInterval : 60000)
            })
          )
        ),
        repeat()
      )
    return fromEvent(document, 'visibilitychange').pipe(
      startWith(null),
      map(() => document.hidden),
      distinctUntilChanged(),
      switchMap((hidden) =>
        hidden
          ? of()
          : this.snapshots.pipe(
              filter((snapshot) => snapshot.bosi === host),
              startWith(null),
              switchMap((snapshot) => {
                if (!snapshot) return poll()
                due = Date.now() + badgeInterval + listGrace
                return poll().pipe(startWith(snapshot))
              })
            )
      ),
      distinctUntilChanged(sameBadges)
    )
  }
  open(selectionId?: string, parameters?: Record<string, XpertViewScalar>) {
    return this.injector
      .get(WorkbenchViewNavigation)
      .openMenu(this.badges()?.bosi, { viewKey: ACTIVITY_VIEW_KEY, selectionId, parameters }, ['/chat/bosi/c'])
  }
}
