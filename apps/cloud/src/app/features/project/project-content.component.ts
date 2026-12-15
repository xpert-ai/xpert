import { HttpClient } from '@angular/common/http'
import { Component, DestroyRef, HostListener, computed, inject, input, signal, viewChildren } from '@angular/core'
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { XpI18nPipe, ZardButtonComponent } from '@xpert-ai/headless-ui'
import type { XpertExtensionViewManifest, XpertViewQuery } from '@xpert-ai/contracts'
import { distinctUntilChanged, filter, firstValueFrom, map } from 'rxjs'
import { z } from 'zod'
import { getErrorMessage, injectViewExtensionApi, Store } from '../../@core'
import { API_XPERT_PROJECT } from '../../@core/constants/app.constants'
import { ProjectAccessContext, projectContentSlot } from './project-access'
import { XpertProjectFacade } from './project.facade'
import { PageLeaveService } from '../../@core/services/page-leave.service'
import { RemoteComponentRendererComponent } from '../../@shared/view-extension/renderers/remote-component-renderer.component'
import {
  ViewClientCommandRegistry,
  type ViewClientCommandContext
} from '../../@shared/view-extension/view-client-command-registry.service'
import {
  contentNavigation,
  contentQuery,
  contentReference,
  type ProjectContentNavigation
} from './project-content-navigation'

/** Project membership owns this surface; installed providers own content and editor semantics. */
@Component({
  standalone: true,
  selector: 'xp-project-content',
  imports: [TranslateModule, XpI18nPipe, ZardButtonComponent, RemoteComponentRendererComponent],
  providers: [ViewClientCommandRegistry],
  host: { class: 'flex h-full min-h-0 min-w-0 flex-col' },
  template: `
    @if (showEntryNavigation()) {
      <nav
        class="flex shrink-0 items-center gap-2 border-b px-3 py-2"
        [attr.aria-label]="'XP.XProject.Library' | translate"
      >
        @for (entry of entries(); track entry.key) {
          <button
            z-button
            zType="ghost"
            [class.bg-muted]="manifest()?.key === entry.key"
            (click)="openEntry(entry.key)"
          >
            {{ entry.title | i18n }}
          </button>
        }
        @if (manifest()?.workbench?.openMode === 'on-demand') {
          <span class="min-w-0 flex-1 truncate text-sm text-muted-foreground">{{ manifest()?.title | i18n }}</span>
          <button z-button zType="ghost" (click)="close()">
            {{ 'XP.XProject.Close' | translate }}
          </button>
        }
      </nav>
    }
    @if (error()) {
      <div role="alert" class="flex items-center gap-3 p-4 text-sm text-destructive">
        <span>{{ error() }}</span>
        <button z-button zType="outline" (click)="reload()">{{ 'XP.Common.ErrorState.Retry' | translate }}</button>
      </div>
    }
    @if (loading() && readableProjectId()) {
      <p role="status" class="p-6 text-sm text-muted-foreground">{{ 'XP.KEY_WORDS.Loading' | translate }}</p>
    }
    @for (opened of visibleFrames(); track opened.manifest.key) {
      <xp-remote-component-renderer
        class="min-h-0 flex-1"
        [class.hidden]="loading() || opened.manifest.key !== manifest()?.key"
        hostType="project"
        [hostId]="projectId()"
        [manifest]="opened.manifest"
        [active]="active() && opened.manifest.key === manifest()?.key"
        [runtimeScope]="scope()"
        [runtimeUserId]="readOnly() ? null : userId()"
        [isolatedOrigin]="readOnly()"
        [query]="opened.query"
        [fillAvailableHeight]="true"
      />
    }
    @if (!loading() && !manifest() && !error()) {
      <p role="status" class="p-6 text-sm text-muted-foreground">{{ 'XP.XProject.LibraryUnavailable' | translate }}</p>
    }
  `
})
export class XpertProjectContentComponent {
  readonly active = input(true)
  private readonly route = inject(ActivatedRoute)
  private readonly router = inject(Router)
  private readonly http = inject(HttpClient)
  private readonly api = injectViewExtensionApi()
  private readonly registry = inject(ViewClientCommandRegistry)
  private readonly store = inject(Store)
  private readonly destroy = inject(DestroyRef)
  readonly frames = viewChildren(RemoteComponentRendererComponent)
  readonly mounted = signal<Array<{ manifest: XpertExtensionViewManifest; query: XpertViewQuery }>>([])
  readonly projectId = signal('')
  readonly userId = toSignal(this.store.user$.pipe(map((user) => user?.id ?? null)), { initialValue: null })
  private readonly access = inject(ProjectAccessContext)
  private readonly facade = inject(XpertProjectFacade)
  // A deep link can arrive before the shell finishes loading its grants.
  readonly readableProjectId = computed(() =>
    this.access.canOpen('library', this.facade.projectAccess()) ? this.facade.project()?.id : null
  )
  readonly readOnly = computed(() => !this.access.can('view.interact', this.facade.projectAccess()))
  readonly scope = computed(() => (this.readOnly() ? null : { projectId: this.projectId() }))
  private readonly discovered = signal<XpertExtensionViewManifest[]>([])
  readonly views = computed(() => this.access.contentViews(this.discovered()))
  readonly visibleFrames = computed(() => {
    const views = this.views()
    return this.mounted().flatMap((opened) => {
      const manifest = views.find((view) => view.key === opened.manifest.key)
      return manifest ? [{ manifest, query: opened.query }] : []
    })
  })
  readonly entries = computed(() => this.views().filter((view) => view.workbench?.openMode !== 'on-demand'))
  readonly manifest = signal<XpertExtensionViewManifest | null>(null)
  readonly showEntryNavigation = computed(() => this.entries().some((entry) => entry.key !== this.manifest()?.key))
  readonly query = signal<XpertViewQuery>({})
  readonly error = signal<string | null>(null)
  readonly loading = signal(true)
  private dirty = false
  private editRevision = 0
  private generation = 0

  constructor() {
    const commands = [
      'workbench.content.resolve',
      'workbench.content.link',
      'workbench.content.copyLink',
      'workbench.content.close',
      'workbench.content.status',
      'workbench.navigation.open',
      'workbench.browser.open',
      'workbench.clipboard.write'
    ]
    const unregister = commands.map((key) =>
      this.registry.register(key, (payload, context) => this.command(key, payload, context))
    )
    this.destroy.onDestroy(() => {
      this.generation++
      unregister.forEach((dispose) => dispose())
    })
    inject(PageLeaveService).register(() => this.prepareLeave(), this.destroy)
    const params = toSignal(this.route.paramMap, { requireSync: true })
    const query = toSignal(this.route.queryParamMap, { requireSync: true })
    const target = computed(() => {
      const id = params().get('id')
      if (!id || id !== this.readableProjectId()) return null
      if (!this.active()) return undefined
      const q = query()
      return JSON.stringify([id, q.get('view'), q.get('viewSelection'), q.get('viewParameters')])
    })
    // Ignore other tabs' URLs without forgetting the last library target. Revocation still clears hidden frames.
    toObservable(target)
      .pipe(
        filter((key) => key !== undefined),
        distinctUntilChanged(),
        takeUntilDestroyed()
      )
      .subscribe(() => void this.load())
  }

  async reload() {
    if (await this.prepareLeave()) {
      this.discovered.set([])
      await this.load()
    }
  }
  private async load() {
    const generation = ++this.generation
    const { paramMap, queryParamMap: params } = this.route.snapshot
    const projectId = paramMap.get('id')
    this.error.set(null)
    if (!projectId || projectId !== this.readableProjectId()) {
      this.dirty = false
      this.loading.set(true)
      this.projectId.set('')
      this.mounted.set([])
      this.discovered.set([])
      this.manifest.set(null)
      return
    }
    try {
      if (projectId !== this.projectId() || !this.views().length) {
        this.loading.set(true)
        const views = await firstValueFrom(this.api.getSlotViews('project', projectId, projectContentSlot))
        if (generation !== this.generation) return
        this.mounted.set([])
        this.projectId.set(projectId)
        this.discovered.set(
          views.filter((view) => view.view.type === 'remote_component' && this.registry.supportsView(view))
        )
      }
      const key = params.get('view')
      const view = key ? this.views().find((item) => item.key === key) : this.entries()[0]
      if (key && !view) throw new Error('PROJECT_CONTENT_VIEW_UNAVAILABLE')
      const requested = contentQuery(params.get('viewSelection'), params.get('viewParameters'))
      const existing = this.mounted().find((item) => item.manifest.key === view?.key)
      const query =
        existing && JSON.stringify(existing.query) === JSON.stringify(requested) ? existing.query : requested
      this.dirty = false
      this.query.set(query)
      this.manifest.set(view ?? null)
      if (view) {
        // Reordering live iframes can reload them. Only remove an editor when it is replaced or closed.
        this.mounted.update((opened) => {
          const retained = opened.filter(
            (item) => item === existing || item.manifest.workbench?.openMode !== 'on-demand'
          )
          if (!existing) return [...retained, { manifest: view, query }]
          return retained.map((item) => (item === existing ? { manifest: view, query } : item))
        })
      }
    } catch (error) {
      if (generation === this.generation) {
        this.manifest.set(null)
        this.error.set(getErrorMessage(error))
      }
    } finally {
      if (generation === this.generation) this.loading.set(false)
    }
  }

  async prepareLeave() {
    if (!this.dirty) return true
    const generation = this.generation
    const revision = this.editRevision
    const resourceId = this.query().selectionId
    const frame = this.frames().find((item) => item.manifest().key === this.manifest()?.key)
    if (!resourceId || !frame || !(await frame.prepareEditorClose(resourceId))) return false
    // The clean status may arrive after the tab is hidden. Acknowledge only this editor's saved revision.
    if (generation !== this.generation || !this.frames().includes(frame)) return false
    if (this.dirty && revision !== this.editRevision) return false
    this.dirty = false
    return true
  }
  openEntry(viewKey: string) {
    void this.navigate({ target: 'workbench.view', viewKey })
  }
  close() {
    const first = this.entries()[0]
    if (first) this.openEntry(first.key)
  }
  private async navigate(target: ProjectContentNavigation) {
    if (!this.views().some((view) => view.key === target.viewKey)) return { success: false, code: 'view_unavailable' }
    if (!(await this.prepareLeave())) return { success: false, code: 'unsaved_changes' }
    const success = await this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: 'merge',
      queryParams: {
        view: target.viewKey,
        viewSelection: target.selectionId ?? null,
        contentResource: target.selectionId ?? null,
        viewParameters: target.parameters ? JSON.stringify(target.parameters) : null
      }
    })
    return { success }
  }
  private current(context: ViewClientCommandContext) {
    return (
      this.active() &&
      context.hostType === 'project' &&
      context.hostId === this.projectId() &&
      context.viewKey === this.manifest()?.key
    )
  }
  private async command(key: string, payload: unknown, context: ViewClientCommandContext): Promise<unknown> {
    if (this.readOnly() || !this.current(context)) return { success: false, code: 'stale_context' }
    const generation = this.generation
    try {
      if (key === 'workbench.content.status') {
        const value = z.object({ resourceId: z.string(), dirty: z.boolean() }).parse(payload)
        if (value.resourceId !== this.query().selectionId) return { success: false, code: 'stale_context' }
        if (value.dirty) this.editRevision++
        this.dirty = value.dirty
        return { success: true }
      }
      if (key === 'workbench.navigation.open') return this.navigate(contentNavigation.parse(payload))
      if (key === 'workbench.content.close') {
        if (!(await this.prepareLeave())) return { success: false, code: 'unsaved_changes' }
        setTimeout(() => {
          if (generation === this.generation && this.current(context)) this.close()
        }, 0)
        return { success: true }
      }
      if (key === 'workbench.clipboard.write') {
        await navigator.clipboard.writeText(z.object({ text: z.string() }).parse(payload).text)
        return { success: true }
      }
      if (key === 'workbench.browser.open') {
        const value = z.object({ url: z.string().url() }).parse(payload)
        if (!['https:', 'http:'].includes(new URL(value.url).protocol)) return { success: false, code: 'invalid_url' }
        window.open(value.url, '_blank', 'noopener,noreferrer')
        return { success: true }
      }
      const { blockId, ...resource } = contentReference.parse(payload)
      const resolved = await firstValueFrom(
        this.http.post<Pick<ProjectContentNavigation, 'viewKey' | 'selectionId' | 'parameters'>>(
          `${API_XPERT_PROJECT}/${encodeURIComponent(this.projectId())}/content-files/resolve`,
          resource
        )
      )
      if (generation !== this.generation || !this.current(context)) return { success: false, code: 'stale_context' }
      const navigation: ProjectContentNavigation = {
        target: 'workbench.view',
        viewKey: resolved.viewKey,
        selectionId: 'selectionId' in resolved ? resolved.selectionId : resource.resourceId,
        parameters: { ...('parameters' in resolved ? resolved.parameters : {}), ...(blockId ? { blockId } : {}) }
      }
      if (key === 'workbench.content.resolve') return { success: true, navigation }
      const url = new URL(`/project/${encodeURIComponent(this.projectId())}/library`, window.location.origin)
      if (this.store.organizationId) url.searchParams.set('organizationId', this.store.organizationId)
      url.searchParams.set('view', navigation.viewKey)
      url.searchParams.set('viewSelection', navigation.selectionId ?? resource.resourceId)
      url.searchParams.set('contentResource', resource.resourceId)
      url.searchParams.set('viewParameters', JSON.stringify(navigation.parameters))
      if (key === 'workbench.content.copyLink') await navigator.clipboard.writeText(url.href)
      return { success: true, url: url.href }
    } catch (error) {
      return { success: false, code: 'content_command_failed', message: getErrorMessage(error) }
    }
  }
  @HostListener('window:beforeunload', ['$event']) beforeUnload(event: BeforeUnloadEvent) {
    if (this.dirty) {
      event.preventDefault()
      event.returnValue = ''
    }
  }
}
