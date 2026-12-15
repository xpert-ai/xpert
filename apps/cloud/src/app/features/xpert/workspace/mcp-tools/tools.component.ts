import { WorkspaceHeadingComponent } from '../workspace-heading.component'
import { ZardButtonComponent, ZardIconComponent, ZardTableImports } from '@xpert-ai/headless-ui'
import { onWorkspaceLaunch } from '../workspace-launch'
import { Dialog } from '@angular/cdk/dialog'

import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  linkedSignal
} from '@angular/core'

import { TranslateModule } from '@ngx-translate/core'
import { describeService, identities, McpIdentity, McpServiceRow } from '@cloud/app/@shared/mcp/inspector/mcp-service'
import { McpInspectorComponent } from '@cloud/app/@shared/mcp/inspector/inspector.component'
import { TXpertMCPManageComponentRet } from '@cloud/app/@shared/mcp'
import { derivedAsync } from 'ngxtension/derived-async'
import { BehaviorSubject, catchError, of, forkJoin, startWith } from 'rxjs'
import { map, switchMap } from 'rxjs/operators'
import {
  McpConsumerOAuthClientService,
  IXpertMCPTemplate,
  injectHelpWebsite,
  IXpertToolset,
  OrderTypeEnum,
  routeAnimations,
  TMCPServer,
  XpertToolsetCategoryEnum,
  XpertToolsetService
} from '../../../../@core'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { injectQueryParams } from 'ngxtension/inject-query-params'
import { MCPImportJsonComponent, MCPMarketplaceComponent, XpertMCPManageComponent } from '@cloud/app/@shared/mcp'

// The previous @3xl layout fits a service list and an 18rem inspector at 48rem (14px root).
const MIN_SPLIT_WIDTH = 672

@Component({
  standalone: true,
  imports: [
    WorkspaceHeadingComponent,
    ZardButtonComponent,
    ZardIconComponent,
    TranslateModule,
    McpInspectorComponent,
    ...ZardTableImports,
    MCPMarketplaceComponent
  ],
  selector: 'xpert-workspace-mcp-tools',
  host: { class: '@container min-h-0 flex-1' },
  templateUrl: './tools.component.html',
  styleUrl: '../resource-grid.css',
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertWorkspaceMCPToolsComponent {
  readonly #dialog = inject(Dialog)
  readonly toolsetService = inject(XpertToolsetService)
  readonly homeComponent = inject(XpertWorkspaceHomeComponent)
  readonly queryCategory = injectQueryParams('category')

  // Inputs
  readonly inline = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  // States
  readonly splitView = signal(false)

  readonly helpWebsite = injectHelpWebsite()
  readonly workspace = this.homeComponent.workspace
  readonly workspaceId = computed(() => this.workspace()?.id)
  readonly tags = this.homeComponent.tags
  readonly searchText = this.homeComponent.searchText

  readonly refresh$ = new BehaviorSubject<void>(null)

  readonly #oauth = inject(McpConsumerOAuthClientService)
  readonly showTemplates = signal(false)
  readonly attention = signal(false)
  readonly selectedId = linkedSignal(() => {
    this.workspaceId()
    return ''
  })
  readonly canWrite = this.homeComponent.canWriteWorkspace
  readonly canRun = computed(() => !!this.workspace() && this.homeComponent.workspaceService.canRun(this.workspace()))
  readonly failed = linkedSignal(() => {
    this.workspaceId()
    this.canWrite()
    this.canRun()
    return false
  })
  readonly #toolsets = derivedAsync(() => {
    const id = this.workspaceId()
    const write = this.canWrite()
    if (!id) return of([])
    const request = write
      ? this.toolsetService
          .getAllByWorkspace(id, {
            where: { category: XpertToolsetCategoryEnum.MCP },
            relations: ['createdBy', 'tags', 'tools'],
            order: { updatedAt: OrderTypeEnum.DESC }
          })
          .pipe(map(({ items }) => items))
      : this.canRun()
        ? this.toolsetService.listMcpServices(id)
        : of<IXpertToolset[]>([])
    return this.refresh$.pipe(
      switchMap(() =>
        request.pipe(
          catchError(() => {
            this.failed.set(true)
            return of<IXpertToolset[]>([])
          })
        )
      ),
      startWith(null)
    )
  })
  readonly rows = derivedAsync(() => {
    const items = this.#toolsets()
    const ws = this.workspaceId()
    if (!items?.length) return of<McpServiceRow[]>([])
    return forkJoin(
      items.map((item) => {
        const entries = identities(item)
        const sources = entries.map((entry) =>
          entry.server.auth?.type !== 'oauth'
            ? of(entry)
            : this.#oauth.status(ws, item.id, entry.key).pipe(
                map(({ status }): McpIdentity => ({ ...entry, status })),
                catchError(() => of<McpIdentity>({ ...entry, status: 'error' }))
              )
        )
        return sources.length
          ? forkJoin(sources).pipe(map((servers) => describeService(item, servers)))
          : of(describeService(item, []))
      })
    ).pipe(startWith(items.map((item) => describeService(item, identities(item)))))
  })
  readonly filtered = computed(() => {
    const text = this.searchText()?.trim().toLowerCase()
    const tags = this.tags()
    return (this.rows() ?? []).filter(
      ({ item, servers, attention }) =>
        (!this.attention() || attention) &&
        (!tags?.length || tags.some((tag) => item.tags?.some((t) => t.name === tag.name))) &&
        (!text ||
          [
            item.name,
            item.description,
            ...(item.tools ?? []).map((t) => t.name),
            ...(item.tags ?? []).map((t) => t.name),
            ...servers.map((s) => s.host)
          ].some((v) => v?.toLowerCase().includes(text)))
    )
  })
  readonly toolsets = computed(() => this.filtered().map((row) => row.item))
  readonly selected = computed(
    () =>
      this.filtered().find((row) => row.item.id === this.selectedId()) ?? (this.splitView() ? this.filtered()[0] : null)
  )
  readonly loading = computed(() => !this.#toolsets())
  private lastTrigger: HTMLElement
  choose(row: McpServiceRow, event: Event) {
    const target = event.currentTarget as HTMLElement
    this.lastTrigger = target.matches('button') ? target : target.querySelector('button')
    this.selectedId.set(row.item.id)
  }
  returnToList() {
    this.selectedId.set('')
    this.lastTrigger?.focus()
  }
  constructor() {
    // Pinned navigation can change the usable workspace width without resizing the viewport.
    const observer = new ResizeObserver(([entry]) => this.splitView.set(entry.contentRect.width >= MIN_SPLIT_WIDTH))
    observer.observe(inject(ElementRef<HTMLElement>).nativeElement)
    inject(DestroyRef).onDestroy(() => observer.disconnect())

    onWorkspaceLaunch(this.homeComponent, 'mcp', {
      create: () => this.createTool(),
      items: () => this.toolsets(),
      open: (item) => this.selectedId.set(item.id)
    })
  }

  refresh() {
    this.failed.set(false)
    this.refresh$.next()
  }

  createTool(template?: IXpertMCPTemplate) {
    if (!this.canWrite()) return
    let toolset: Partial<IXpertToolset> = null
    let mcpServer: TMCPServer = null
    if (template) {
      mcpServer = template.server
      toolset = {
        name: template.name,
        description: template.description,
        category: XpertToolsetCategoryEnum.MCP,
        type: template.server.type,
        schema: JSON.stringify({ mcpServers: { '': mcpServer } })
      }
      if (typeof template.icon === 'string') {
        toolset.avatar = {
          url: template.icon
        }
      }
    }
    this.#dialog
      .open<TXpertMCPManageComponentRet>(XpertMCPManageComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        disableClose: true,
        data: {
          workspaceId: this.workspaceId(),
          toolset
        }
      })
      .closed.subscribe({
        next: (saved) => {
          if (saved?.saved || saved?.deleted) {
            if (saved?.toolset?.id) this.selectedId.set(saved.toolset.id)
            this.refresh()
          }
        }
      })
  }

  importFromJson(event: Event) {
    if (!this.canWrite()) return
    event.stopPropagation()
    this.#dialog
      .open<boolean>(MCPImportJsonComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        disableClose: true,
        data: { workspaceId: this.workspaceId(), names: this.#toolsets()?.map((item) => item.name) ?? [] }
      })
      .closed.subscribe((saved) => {
        if (saved) this.refresh()
      })
  }

  openToolset(toolset: IXpertToolset) {
    if (!this.canWrite()) return
    this.#dialog
      .open<TXpertMCPManageComponentRet>(XpertMCPManageComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        disableClose: true,
        data: {
          workspaceId: this.workspaceId(),
          toolsetId: toolset.id
        }
      })
      .closed.subscribe({
        next: (saved) => {
          if (saved?.saved || saved?.deleted) {
            if (saved?.toolset?.id) this.selectedId.set(saved.toolset.id)
            this.refresh()
          }
        }
      })
  }
}
