import { HttpClient } from '@angular/common/http'
import { Component, DestroyRef, HostListener, computed, inject, signal, viewChildren } from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { XpI18nPipe, ZardButtonComponent } from '@xpert-ai/headless-ui'
import type { XpertExtensionViewManifest, XpertViewQuery } from '@xpert-ai/contracts'
import type { ContentEditorResolution } from '@xpert-ai/plugin-sdk'
import { combineLatest, firstValueFrom, map } from 'rxjs'
import { z } from 'zod'
import { getErrorMessage, injectViewExtensionApi, Store } from '../../@core'
import { API_XPERT_PROJECT } from '../../@core/constants/app.constants'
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
    @if (entries().length) {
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
            {{ 'Common.Close' | translate: { Default: 'Close' } }}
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
    @if (loading()) {
      <p role="status" class="p-6 text-sm text-muted-foreground">{{ 'XP.KEY_WORDS.Loading' | translate }}</p>
    }
    @for (opened of mounted(); track opened.manifest.key) {
      <xp-remote-component-renderer
        class="min-h-0 flex-1"
        [class.hidden]="loading() || opened.manifest.key !== manifest()?.key"
        hostType="project"
        [hostId]="projectId()"
        [manifest]="opened.manifest"
        [active]="opened.manifest.key === manifest()?.key"
        [runtimeScope]="scope()"
        [runtimeUserId]="userId()"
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
  readonly scope = computed(() => ({ projectId: this.projectId() }))
  readonly views = signal<XpertExtensionViewManifest[]>([])
  readonly entries = computed(() => this.views().filter((view) => view.workbench?.openMode !== 'on-demand'))
  readonly manifest = signal<XpertExtensionViewManifest | null>(null)
  readonly query = signal<XpertViewQuery>({})
  readonly error = signal<string | null>(null)
  readonly loading = signal(true)
  private dirty = false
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
    combineLatest([this.route.parent!.paramMap, this.route.queryParamMap])
      .pipe(takeUntilDestroyed())
      .subscribe(() => void this.load())
  }

  async reload() {
    if (await this.prepareLeave()) {
      this.views.set([])
      await this.load()
    }
  }
  private async load() {
    const generation = ++this.generation
    const projectId = this.route.parent!.snapshot.paramMap.get('id')
    if (!projectId) return
    this.error.set(null)
    try {
      if (projectId !== this.projectId() || !this.views().length) {
        this.loading.set(true)
        const views = await firstValueFrom(this.api.getSlotViews('project', projectId, 'project.content'))
        if (generation !== this.generation) return
        this.mounted.set([])
        this.projectId.set(projectId)
        this.views.set(
          views.filter((view) => view.view.type === 'remote_component' && this.registry.supportsView(view))
        )
      }
      const params = this.route.snapshot.queryParamMap
      const key = params.get('view')
      const view = key ? this.views().find((item) => item.key === key) : this.entries()[0]
      if (key && !view) throw new Error('PROJECT_CONTENT_VIEW_UNAVAILABLE')
      const query = contentQuery(params.get('viewSelection'), params.get('viewParameters'))
      this.dirty = false
      this.query.set(query)
      this.manifest.set(view ?? null)
      if (view)
        this.mounted.update((opened) => [
          ...opened.filter(
            (item) => item.manifest.key !== view.key && item.manifest.workbench?.openMode !== 'on-demand'
          ),
          { manifest: view, query }
        ])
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
    const resourceId = this.query().selectionId
    const frame = this.frames().find((item) => item.manifest().key === this.manifest()?.key)
    return !!resourceId && (await frame?.prepareEditorClose(resourceId)) === true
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
      context.hostType === 'project' && context.hostId === this.projectId() && context.viewKey === this.manifest()?.key
    )
  }
  private async command(key: string, payload: unknown, context: ViewClientCommandContext): Promise<unknown> {
    if (!this.current(context)) return { success: false, code: 'stale_context' }
    const generation = this.generation
    try {
      if (key === 'workbench.content.status') {
        const value = z.object({ resourceId: z.string(), dirty: z.boolean() }).parse(payload)
        if (value.resourceId !== this.query().selectionId) return { success: false, code: 'stale_context' }
        this.dirty = value.dirty
        return { success: true }
      }
      if (key === 'workbench.navigation.open') return this.navigate(contentNavigation.parse(payload))
      if (key === 'workbench.content.close') {
        if (!(await this.prepareLeave())) return { success: false, code: 'unsaved_changes' }
        setTimeout(() => {
          if (generation === this.generation) this.close()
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
        this.http.post<ContentEditorResolution>(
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
