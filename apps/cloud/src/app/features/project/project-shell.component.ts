import { CommonModule } from '@angular/common'
import { CdkTrapFocus } from '@angular/cdk/a11y'
import { Dialog } from '@angular/cdk/dialog'
import { Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { DestroyRef } from '@angular/core'
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import {
  ZardAvatarComponent,
  ZardButtonComponent,
  ZardIconComponent,
  ZardPopoverComponent,
  ZardPopoverDirective
} from '@xpert-ai/headless-ui'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { map, distinctUntilChanged, filter, startWith } from 'rxjs'
import { XpertProjectFacade } from './project.facade'
import { XpertProjectAssistantPopoverComponent } from './project-assistant-popover.component'
import { XpertProjectChatPanelComponent } from './project-chat-panel.component'
import { XpertProjectConnectorsDialogComponent } from './project-connectors-dialog.component'
import { ProjectAccessContext } from './project-access'
import { PROJECT_LIST_LINK } from './project-navigation'
import { ProjectViewTabsComponent } from './project-view-tabs.component'
import { ASSISTANT_CHAT_SEND_MESSAGE_COMMAND, resolveI18nText } from '@xpert-ai/contracts'
import { ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension/view-client-command-registry.service'
import { PageLeaveService } from '@cloud/app/@core/services/page-leave.service'
import { toSendUserMessageParams } from '../assistant/assistant-chat-client-command'

@Component({
  standalone: true,
  selector: 'xp-project-shell',
  imports: [
    CommonModule,
    CdkTrapFocus,
    ZardPopoverComponent,
    ZardPopoverDirective,
    RouterLink,
    RouterOutlet,
    ProjectViewTabsComponent,
    TranslateModule,
    ZardAvatarComponent,
    ZardIconComponent,
    ZardButtonComponent,
    XpertProjectAssistantPopoverComponent,
    XpertProjectChatPanelComponent
  ],
  template: `
    @if (access.unavailable()) {
      <div class="flex h-full flex-col items-center justify-center gap-4 p-6" role="alert">
        <span>{{ 'ProjectShare.Unavailable' | translate }}</span>
        <button type="button" z-button zType="outline" (click)="retryProject()">
          {{ 'ProjectShare.Retry' | translate }}
        </button>
      </div>
    } @else {
      <div
        class="xp-project-shell relative flex h-full min-h-full min-w-0 overflow-hidden bg-background"
        [class.cursor-col-resize]="chatPanelResizing()"
        [class.select-none]="chatPanelResizing()"
      >
        <div class="flex min-h-0 min-w-0 flex-1 flex-col">
          <header class="@container/project sticky top-0 z-30 shrink-0 bg-background">
            <div
              class="flex min-h-16 min-w-0 items-center gap-2 px-3 py-2 @min-[48rem]/project:gap-4 @min-[48rem]/project:px-5"
            >
              @if (access.can('project.list') ? projectListLink() : null; as listLink) {
                <a
                  z-button
                  zType="ghost"
                  zSize="icon"
                  zShape="circle"
                  [routerLink]="listLink"
                  class="group/back relative size-10 bg-info/10 text-info transition-colors duration-200 ease-in-out focus-visible:bg-muted focus-visible:text-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11 motion-reduce:transition-none"
                  [attr.aria-label]="'XP.XProject.BackToProjects' | translate"
                  [title]="'XP.XProject.BackToProjects' | translate"
                >
                  <z-icon
                    zType="huge-folder"
                    class="size-5 transition-opacity duration-200 ease-in-out group-hover/back:opacity-0 group-focus-visible/back:opacity-0 motion-reduce:transition-none"
                    aria-hidden="true"
                  />
                  <z-icon
                    zType="huge-arrow-left"
                    class="absolute size-5 opacity-0 transition-opacity duration-200 ease-in-out group-hover/back:opacity-100 group-focus-visible/back:opacity-100 motion-reduce:transition-none"
                    aria-hidden="true"
                  />
                </a>
              } @else {
                <span
                  class="flex size-10 shrink-0 items-center justify-center rounded-full bg-info/10 text-info pointer-coarse:size-11"
                  aria-hidden="true"
                >
                  <z-icon zType="huge-folder" class="size-5" />
                </span>
              }
              <div class="min-w-0 flex-1">
                @let typeTitle = activeProject() ? projectTypeTitle() || ('XP.XProject.Unclassified' | translate) : '';
                <p class="min-h-4 truncate text-xs text-muted-foreground" [title]="typeTitle">{{ typeTitle }}</p>
                <h1 class="truncate text-lg font-semibold" [title]="activeProject()?.name || ''">
                  {{ activeProject()?.name || ('XP.XProject.ProjectFallback' | translate) }}
                </h1>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                @if (readOnly()) {
                  <span class="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{{
                    'ProjectShare.ReadOnly' | translate
                  }}</span>
                }
                @if (activeProject() && !readOnly()) {
                  <button
                    z-button
                    zType="outline"
                    type="button"
                    class="shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                    [attr.aria-label]="'XP.XProject.ProjectConnectors' | translate"
                    [title]="'XP.XProject.ProjectConnectors' | translate"
                    (click)="openProjectConnectors()"
                  >
                    <z-icon zType="huge-plug" aria-hidden="true" />
                    <span class="hidden @min-[48rem]/project:inline">{{
                      'XP.XProject.ProjectConnectors' | translate
                    }}</span>
                  </button>
                }
                <button
                  #projectDetailsTrigger
                  z-button
                  zType="ghost"
                  type="button"
                  class="rounded-full bg-muted px-2 text-xs text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                  zPopover
                  [zContent]="projectDetails"
                  zPlacement="bottom"
                  zAlign="end"
                  (zVisibleChange)="projectDetailsOpen.set($event)"
                  [attr.aria-expanded]="projectDetailsOpen()"
                  [attr.aria-controls]="projectDetailsOpen() ? 'project-details-panel' : null"
                  [attr.aria-label]="'XP.XProject.ProjectDetails' | translate"
                  [title]="'XP.XProject.ProjectDetails' | translate"
                  aria-haspopup="dialog"
                >
                  @if (facade.project()?.status) {
                    <span class="hidden @min-[30rem]/project:inline">{{
                      'XP.XProject.ProjectStatusValue.' + facade.project()?.status | translate
                    }}</span>
                    <z-icon zType="huge-info" class="@min-[30rem]/project:hidden" aria-hidden="true" />
                  } @else {
                    <z-icon zType="huge-info" class="@min-[40rem]/project:hidden" aria-hidden="true" />
                    <span class="hidden @min-[40rem]/project:inline">{{
                      'XP.XProject.ProjectDetails' | translate
                    }}</span>
                    <z-icon zType="huge-chevron-down" class="hidden @min-[40rem]/project:block" aria-hidden="true" />
                  }
                </button>
                <button
                  z-button
                  type="button"
                  zType="ghost"
                  zSize="icon"
                  [zDisabled]="facade.projectLoading()"
                  (click)="retryProject()"
                  [attr.aria-label]="'XP.XProject.OverviewPage.Refresh' | translate"
                  [title]="'XP.XProject.OverviewPage.Refresh' | translate"
                >
                  <z-icon zType="huge-refresh" aria-hidden="true" />
                </button>
                @if (activeProject(); as project) {
                  <xp-project-assistant-popover
                    [project]="project"
                    [access]="readOnly() ? null : facade.projectAccess()"
                    [attr.title]="readOnly() ? ('ProjectShare.ReadOnlyHint' | translate) : null"
                    [class.cursor-not-allowed]="readOnly()"
                    (opened)="closeChatPanel(false)"
                  />
                }
              </div>
            </div>
            <nav
              class="z-tab-divider flex w-full gap-1 overflow-x-auto border-t border-border px-3 @min-[48rem]/project:px-5"
              [attr.aria-label]="'XP.XProject.ProjectNavigation' | translate"
            >
              @for (tab of tabs; track tab.path) {
                @let enabled = canOpen(tab.path);
                <a
                  class="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 py-2 text-base transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11"
                  [routerLink]="enabled ? tabLink(tab.path) : null"
                  [attr.aria-disabled]="enabled ? null : true"
                  [attr.role]="enabled ? null : 'link'"
                  [attr.title]="enabled ? null : ('ProjectShare.ReadOnlyHint' | translate)"
                  queryParamsHandling="preserve"
                  [class]="
                    !enabled
                      ? 'border-transparent text-muted-foreground opacity-55 cursor-not-allowed'
                      : activeTab() === tab.path
                        ? 'border-foreground text-foreground font-medium'
                        : 'border-transparent text-muted-foreground'
                  "
                  [attr.aria-current]="activeTab() === tab.path ? 'page' : null"
                >
                  <z-icon [zType]="tab.icon" class="mr-2 size-4" aria-hidden="true" />
                  {{ tab.label | translate }}
                </a>
              }
            </nav>
            <ng-template #projectDetails>
              <z-popover
                id="project-details-panel"
                role="dialog"
                aria-labelledby="project-details-heading"
                class="max-h-[calc(100dvh-2rem)] w-96 max-w-[calc(100vw-2rem)] overflow-y-auto p-4"
                cdkTrapFocus
                [cdkTrapFocusAutoCapture]="true"
              >
                <div class="mb-3 flex items-center justify-between gap-3">
                  <h2 id="project-details-heading" class="text-base font-semibold">
                    {{ 'XP.XProject.ProjectDetails' | translate }}
                  </h2>
                  <button
                    z-button
                    zType="ghost"
                    zSize="icon"
                    type="button"
                    cdkFocusInitial
                    class="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                    [attr.aria-label]="'XP.XProject.Close' | translate"
                    (click)="projectDetailsPopover()?.hide()"
                  >
                    <z-icon zType="huge-close" aria-hidden="true" />
                  </button>
                </div>
                <p class="mb-4 break-words text-sm font-medium [overflow-wrap:anywhere]">
                  {{ facade.project()?.name || ('XP.XProject.ProjectFallback' | translate) }}
                </p>
                <dl class="space-y-3 text-sm">
                  @if (facade.project()?.owner; as owner) {
                    <div class="grid grid-cols-[minmax(5rem,auto)_minmax(0,1fr)] items-center gap-3">
                      <dt class="text-muted-foreground">{{ 'XP.XProject.ListView.Owner' | translate }}</dt>
                      <dd class="flex min-w-0 items-center gap-2">
                        <z-avatar
                          zSize="sm"
                          class="shrink-0"
                          [zSrc]="owner.imageUrl || ''"
                          [zAlt]="ownerName()"
                          [zFallback]="ownerName().slice(0, 1)"
                        />
                        <span class="break-words [overflow-wrap:anywhere]">{{ ownerName() }}</span>
                      </dd>
                    </div>
                  }
                  @if (facade.project()?.settings?.managementMode; as managementMode) {
                    <div class="grid grid-cols-[minmax(5rem,auto)_minmax(0,1fr)] gap-3">
                      <dt class="text-muted-foreground">{{ 'XP.XProject.ProjectMode' | translate }}</dt>
                      <dd>
                        {{
                          'XP.XProject.' + (managementMode === 'advanced' ? 'AdvancedMode' : 'SimpleMode') | translate
                        }}
                      </dd>
                    </div>
                  }
                  @if (facade.project()?.updatedAt; as updatedAt) {
                    <div class="grid grid-cols-[minmax(5rem,auto)_minmax(0,1fr)] gap-3">
                      <dt class="text-muted-foreground">{{ 'XP.XProject.UpdatedColumn' | translate }}</dt>
                      <dd>
                        <time [attr.datetime]="updatedAt">{{ updatedAt | date: 'mediumDate' }}</time>
                      </dd>
                    </div>
                  }
                  @if (facade.tasks().length) {
                    <div class="grid grid-cols-[minmax(5rem,auto)_minmax(0,1fr)] gap-3">
                      <dt class="text-muted-foreground">{{ 'XP.XProject.PlanProgress' | translate }}</dt>
                      <dd>
                        {{
                          'XP.XProject.ListView.TaskProgress'
                            | translate: { done: completedTaskCount(), total: facade.tasks().length }
                        }}
                      </dd>
                    </div>
                  }
                </dl>
                @if (facade.project()?.description; as description) {
                  <p
                    class="mt-4 whitespace-pre-wrap break-words border-t border-border pt-3 text-sm text-muted-foreground [overflow-wrap:anywhere]"
                  >
                    {{ description }}
                  </p>
                }
              </z-popover>
            </ng-template>
          </header>
          <div class="flex h-full min-h-0 w-full min-w-0 flex-1 items-stretch">
            <main class="h-full min-h-0 min-w-0 flex-1 overflow-y-auto bg-background">
              @if (activeProject() && canOpen(activeTab())) {
                <xp-project-view-tabs [projectId]="id()" [path]="routePath()" [readOnly]="readOnly()" />
              } @else if (activeProject() && !canOpen(activeTab())) {
                <p class="p-6 text-muted-foreground" role="alert">{{ 'ProjectShare.Unavailable' | translate }}</p>
              }
              <router-outlet />
            </main>
          </div>
        </div>
        @if (chatPanelOpen() && canUseAssistant()) {
          <aside
            id="project-experts-panel"
            role="dialog"
            [attr.aria-label]="'XP.XProject.ProjectExperts' | translate"
            class="fixed bottom-3 right-3 z-50 h-[min(78dvh,44rem)] max-w-[calc(100vw-1.5rem)]"
            [style.width.px]="chatPanelWidth()"
          >
            <xp-project-chat-panel
              [project]="facade.project()"
              [projectId]="id()"
              [assistantKey]="chatAssistantKey()"
              [eligibleAssistantIds]="chatEligibleAssistantIds()"
              [initialThreadId]="chatThreadId()"
              [floating]="true"
              [resizeMinWidth]="chatPanelMinWidth"
              [resizeMaxWidth]="chatPanelMaxWidth"
              [resizeWidth]="chatPanelWidth()"
              (resizeStart)="startChatPanelResize($event.event, $event.panel, $event.handle)"
              (resizeLost)="onChatPanelResizeLostPointerCapture()"
              (resizeKeydown)="onChatPanelResizeKeydown($event)"
              (closed)="closeChatPanel()"
              (expertChanged)="onChatExpertChanged($event)"
              (threadChanged)="onChatThreadChanged($event)"
            />
          </aside>
        }
        @if (facade.projectLoading()) {
          <div class="absolute inset-0 z-40 flex items-center justify-center bg-background/80 backdrop-blur-[1px]">
            <div
              class="flex items-center gap-2 rounded-md border border-divider-subtle bg-components-card-bg px-4 py-3 text-sm text-text-secondary shadow-sm"
            >
              <z-icon
                zType="huge-loader"
                class="inline-flex size-[1em] text-[length:inherit] animate-spin text-primary"
                aria-hidden="true"
              />
              <span>{{ 'XP.XProject.LoadingProject' | translate }}</span>
            </div>
          </div>
        } @else if (facade.projectError(); as error) {
          <div class="absolute inset-0 z-40 flex items-center justify-center bg-background/80 px-4 backdrop-blur-[1px]">
            <div
              class="flex max-w-md flex-col items-center gap-3 rounded-md border border-text-destructive bg-components-card-bg px-5 py-4 text-center shadow-sm"
            >
              <z-icon
                zType="huge-alert"
                class="inline-flex size-[1em] text-2xl text-text-destructive"
                aria-hidden="true"
              />
              <p class="text-sm text-text-destructive">{{ error }}</p>
              <button z-button zType="outline" type="button" (click)="retryProject()">
                {{ 'XP.XProject.RetryProject' | translate }}
              </button>
            </div>
          </div>
        }
      </div>
    }
  `,
  host: { class: 'block h-full min-h-full w-full min-w-0' }
})
export class XpertProjectShellComponent implements OnDestroy, OnInit {
  readonly access = inject(ProjectAccessContext)
  readonly readOnly = computed(() => !this.access.can('view.interact', this.facade.projectAccess()))
  readonly canManageProject = computed(() => Boolean(this.facade.projectAccess()?.capabilities?.canManage))
  readonly canUseAssistant = computed(() => this.access.can('assistant.use', this.facade.projectAccess()))
  canOpen(path: string) {
    return this.access.canOpen(path, this.facade.projectAccess())
  }
  tabLink(path: string) {
    return path ? ['/project', this.id(), path] : ['/project', this.id()]
  }

  readonly projectListLink = inject(PROJECT_LIST_LINK)
  readonly facade = inject(XpertProjectFacade)
  readonly #dialog = inject(Dialog)
  readonly #route = inject(ActivatedRoute)
  readonly #router = inject(Router)
  readonly #translate = inject(TranslateService)
  readonly #language = toSignal(this.#translate.onLangChange.pipe(map((event) => event.lang)), {
    initialValue: this.#translate.currentLang
  })
  readonly #destroyRef = inject(DestroyRef)
  readonly #pageLeave = inject(PageLeaveService)
  readonly #clientCommands = inject(ViewClientCommandRegistry)
  readonly chatPanel = viewChild(XpertProjectChatPanelComponent)
  readonly projectDetailsPopover = viewChild('projectDetailsTrigger', { read: ZardPopoverDirective })
  readonly projectDetailsTrigger = viewChild('projectDetailsTrigger', { read: ElementRef<HTMLButtonElement> })
  readonly id = signal(this.#route.snapshot.paramMap.get('id') ?? '')
  readonly activeProject = computed(() => {
    const project = this.facade.project()
    return project?.id === this.id() && !this.facade.projectLoading() && !this.facade.projectError() ? project : null
  })
  readonly projectTypeTitle = computed(() => {
    const project = this.activeProject()
    return resolveI18nText(project?.projectTypeSnapshot?.title, this.#language()) || project?.projectTypeKey?.trim()
  })
  readonly projectDetailsOpen = signal(false)
  readonly chatPanelOpen = signal(false)
  readonly chatPanelWidth = signal(512)
  readonly chatPanelResizing = signal(false)
  readonly chatPanelMinWidth = 320
  readonly chatPanelMaxWidth = 640
  readonly chatThreadId = signal<string | null>(null)
  readonly chatAssistantKey = signal<string | null>(null)
  readonly chatEligibleAssistantIds = signal<readonly string[] | null>(null)
  readonly ownerName = computed(() => {
    const owner = this.facade.project()?.owner
    return (
      owner?.name ||
      owner?.fullName ||
      [owner?.firstName, owner?.lastName].filter(Boolean).join(' ') ||
      owner?.username ||
      '—'
    )
  })
  readonly completedTaskCount = computed(
    () => this.facade.tasks().filter((task) => ['done', 'completed'].includes(task.status)).length
  )

  #resizeStartX = 0
  #resizeStartWidth = 0
  #resizePointerId: number | null = null
  #resizeHandle: HTMLElement | null = null
  #resizeMoveListener: ((event: PointerEvent) => void) | null = null
  #resizeEndListener: ((event: PointerEvent) => void) | null = null
  #pendingExpertSelection: ((xpertId: string | null) => void) | null = null
  #unregisterAssistantCommand: (() => void) | null = null
  readonly routePath = toSignal(
    this.#router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      map(() => this.#route.firstChild?.snapshot?.routeConfig?.path ?? '')
    ),
    { initialValue: '' }
  )
  readonly activeTab = computed(() => (this.routePath() === 'pipelines' ? 'timeline' : this.routePath()))
  readonly tabs = [
    { label: 'XP.XProject.Overview', path: '', icon: 'huge-dashboard' },
    { label: 'XP.XProject.Tasks', path: 'timeline', icon: 'huge-check-square' },
    { label: 'XP.XProject.Conversations', path: 'tasks', icon: 'huge-message' },
    { label: 'XP.XProject.Library', path: 'library', icon: 'huge-folder' },
    { label: 'XP.XProject.Config', path: 'config', icon: 'huge-sliders' }
  ]

  constructor() {
    this.#unregisterAssistantCommand = this.#clientCommands.register(
      ASSISTANT_CHAT_SEND_MESSAGE_COMMAND,
      async (payload, context) => {
        if (!this.canUseAssistant() || context.hostType !== 'project' || context.hostId !== this.id()) {
          return { success: false, code: 'unsupported', message: 'This Project assistant is not available.' }
        }

        const candidates = context.manifest.runtime?.featureProviders ?? []
        if (!candidates.length) {
          return { success: false, code: 'unsupported', message: 'No Project expert provides this capability.' }
        }

        const eligibleIds = candidates.map((candidate) => candidate.xpertId)
        this.chatEligibleAssistantIds.set(eligibleIds)
        const selectedId = candidates.length === 1 ? candidates[0].xpertId : await this.selectProjectExpert(eligibleIds)
        if (!selectedId) {
          return { success: false, code: 'cancelled', message: 'Project expert selection was cancelled.' }
        }

        this.chatAssistantKey.set(selectedId)
        this.openChatPanel(selectedId)
        const panel = await this.waitForChatPanel()
        const control = await this.waitForChatControl(panel)
        await control.sendUserMessage(toSendUserMessageParams(payload))
        return { success: true, status: 'sent', xpertId: selectedId }
      }
    )
  }

  ngOnInit() {
    this.#route.paramMap
      .pipe(
        map((params) => params.get('id') ?? ''),
        distinctUntilChanged(),
        takeUntilDestroyed(this.#destroyRef)
      )
      .subscribe((id) => {
        this.id.set(id)
        if (id) void this.facade.loadProject(id)
      })
    this.#route.queryParamMap
      .pipe(
        map((params) => params.get('chat') === 'open'),
        distinctUntilChanged(),
        takeUntilDestroyed(this.#destroyRef)
      )
      .subscribe((open) => this.chatPanelOpen.set(open))
    this.#route.queryParamMap
      .pipe(
        map((params) => params.get('threadId')),
        distinctUntilChanged(),
        takeUntilDestroyed(this.#destroyRef)
      )
      .subscribe((threadId) => this.chatThreadId.set(threadId))
    this.#route.queryParamMap
      .pipe(
        map((params) => params.get('xpert')),
        distinctUntilChanged(),
        takeUntilDestroyed(this.#destroyRef)
      )
      .subscribe((key) => this.chatAssistantKey.set(key))
  }

  async retryProject() {
    const projectId = this.id()
    // Reloading the project removes retained tabs without running route guards.
    if (!projectId || !(await this.#pageLeave.prepareLeave())) return
    if (this.#destroyRef.destroyed || this.id() !== projectId || this.facade.projectLoading()) return
    await this.facade.loadProject(projectId)
  }

  openProjectConnectors() {
    const projectId = this.activeProject()?.id
    if (!projectId || this.readOnly()) return
    this.#dialog.open(XpertProjectConnectorsDialogComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)',
      data: {
        projectId,
        canManage: this.canManageProject()
      }
    })
  }

  ngOnDestroy() {
    this.facade.releaseProject()
    this.stopChatPanelResize()
    this.#pendingExpertSelection?.(null)
    this.#pendingExpertSelection = null
    this.#unregisterAssistantCommand?.()
  }

  startChatPanelResize(event: PointerEvent, panel: HTMLElement, handle?: HTMLElement) {
    if (event.button !== 0) return

    const resizeHandle = handle ?? (event.currentTarget as HTMLElement | null)
    if (!resizeHandle) return

    event.preventDefault()
    event.stopPropagation()
    const bounds = this.chatPanelWidthBounds()
    this.#resizeStartX = event.clientX
    this.#resizeStartWidth = panel.getBoundingClientRect().width
    this.chatPanelWidth.set(this.clampChatPanelWidth(this.#resizeStartWidth, bounds))
    this.chatPanelResizing.set(true)
    this.#resizePointerId = event.pointerId
    this.#resizeHandle = resizeHandle
    resizeHandle.setPointerCapture(event.pointerId)

    this.#resizeMoveListener = (moveEvent) => {
      if (moveEvent.pointerId !== this.#resizePointerId) return

      const nextWidth = this.#resizeStartWidth - (moveEvent.clientX - this.#resizeStartX)
      this.chatPanelWidth.set(this.clampChatPanelWidth(nextWidth, bounds))
      moveEvent.preventDefault()
    }
    this.#resizeEndListener = (endEvent) => {
      if (endEvent.pointerId !== this.#resizePointerId) return
      this.stopChatPanelResize()
    }
    document.addEventListener('pointermove', this.#resizeMoveListener)
    document.addEventListener('pointerup', this.#resizeEndListener)
    document.addEventListener('pointercancel', this.#resizeEndListener)
  }

  onChatPanelResizeLostPointerCapture() {
    if (this.#resizePointerId !== null) this.stopChatPanelResize()
  }

  onChatPanelResizeKeydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 32 : 16
    const delta = event.key === 'ArrowLeft' ? step : event.key === 'ArrowRight' ? -step : 0
    if (!delta) return

    event.preventDefault()
    const bounds = this.chatPanelWidthBounds()
    this.chatPanelWidth.update((width) => this.clampChatPanelWidth(width + delta, bounds))
  }

  private stopChatPanelResize() {
    if (this.#resizeMoveListener) {
      document.removeEventListener('pointermove', this.#resizeMoveListener)
      this.#resizeMoveListener = null
    }
    if (this.#resizeEndListener) {
      document.removeEventListener('pointerup', this.#resizeEndListener)
      document.removeEventListener('pointercancel', this.#resizeEndListener)
      this.#resizeEndListener = null
    }
    const resizeHandle = this.#resizeHandle
    const resizePointerId = this.#resizePointerId
    this.#resizeHandle = null
    this.#resizePointerId = null
    if (resizeHandle && resizePointerId !== null && resizeHandle.hasPointerCapture(resizePointerId)) {
      resizeHandle.releasePointerCapture(resizePointerId)
    }
    this.chatPanelResizing.set(false)
  }

  private chatPanelWidthBounds() {
    const viewportWidth = typeof window === 'undefined' ? this.chatPanelMaxWidth : window.innerWidth
    const viewportMax = Math.max(280, viewportWidth - 24)
    const max = Math.min(this.chatPanelMaxWidth, viewportMax)
    return { min: Math.min(this.chatPanelMinWidth, max), max }
  }

  private clampChatPanelWidth(width: number, bounds: { min: number; max: number }) {
    return Math.round(Math.max(bounds.min, Math.min(bounds.max, width)))
  }

  chatWithExpert(id: string) {
    if (!this.canUseAssistant() || !this.activeProject()?.xperts?.some((x) => x.id === id)) return
    this.chatEligibleAssistantIds.set(null)
    this.openChatPanel(id)
  }

  closeChatPanel(restoreFocus = true) {
    if (!this.chatPanelOpen()) return
    this.stopChatPanelResize()
    if (restoreFocus) this.projectDetailsTrigger()?.nativeElement.focus({ preventScroll: true })
    this.#pendingExpertSelection?.(null)
    this.#pendingExpertSelection = null
    this.chatEligibleAssistantIds.set(null)
    void this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { chat: null },
      queryParamsHandling: 'merge'
    })
  }

  onChatThreadChanged(threadId: string | null) {
    if (threadId === this.chatThreadId()) return
    void this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { threadId },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }

  onChatExpertChanged(xpertId: string | null) {
    if (this.#pendingExpertSelection && xpertId) {
      const resolve = this.#pendingExpertSelection
      this.#pendingExpertSelection = null
      resolve(xpertId)
    }
    void this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { xpert: xpertId, threadId: null },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }

  private selectProjectExpert(eligibleIds: readonly string[]) {
    this.#pendingExpertSelection?.(null)
    this.chatEligibleAssistantIds.set(eligibleIds)
    this.chatAssistantKey.set(null)
    this.openChatPanel(null)
    return new Promise<string | null>((resolve) => {
      this.#pendingExpertSelection = resolve
    })
  }

  private openChatPanel(xpertId: string | null) {
    this.chatPanelOpen.set(true)
    void this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { chat: 'open', xpert: xpertId, threadId: null },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }

  private async waitForChatPanel() {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const panel = this.chatPanel()
      if (panel) return panel
      await nextAnimationFrame()
    }
    throw new Error('Project expert panel did not become available.')
  }

  private async waitForChatControl(panel: XpertProjectChatPanelComponent) {
    for (let attempt = 0; attempt < 900; attempt += 1) {
      const control = panel.control()
      if (control && panel.ready()) return control
      await nextAnimationFrame()
    }
    throw new Error('Project expert ChatKit did not become ready.')
  }
}

function nextAnimationFrame() {
  return new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
}
