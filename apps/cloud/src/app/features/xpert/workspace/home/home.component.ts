import { Dialog } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  HostListener,
  inject,
  model,
  signal,
  viewChild
} from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, NavigationEnd, Router, RouterModule } from '@angular/router'
import { injectWorkspace, Store } from '@cloud/app/@core/state'
import {
  ZardIconComponent,
  ZardButtonComponent,
  XpI18nPipe,
  injectConfirmUnique,
  XpCommonModule,
  ZardSearchInputComponent,
  ZardMenuImports,
  ZardBadgeComponent,
  ZardDividerComponent,
  debouncedSignal,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'

import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { TagFilterComponent } from 'apps/cloud/src/app/@shared/tag'
import { concat } from 'lodash-es'
import { injectParams } from 'ngxtension/inject-params'
import { PermissionsEnum } from '@xpert-ai/contracts'
import { BehaviorSubject, firstValueFrom } from 'rxjs'
import { debounceTime, filter, map, startWith, tap } from 'rxjs/operators'
import {
  getErrorMessage,
  injectTags,
  injectUser,
  ITag,
  IXpertWorkspace,
  OrderTypeEnum,
  routeAnimations,
  TagCategoryEnum,
  ToastrService,
  XpertAPIService,
  XpertToolsetCategoryEnum,
  XpertToolsetService,
  XpertTypeEnum,
  XpertWorkspaceService
} from '../../../../@core'
import { injectWorkspaceSettings } from '../settings/open-settings'
import { XpertWorkspaceWelcomeComponent } from '../welcome/welcome.component'

import { CustomConnectorsDialogComponent } from '../connectors/custom-connectors-dialog.component'
import { TagCatalogStatusComponent } from '../../../../@shared/tag/catalog-status/tag-catalog-status.component'

import { categories, library, overview, workspaceText } from '../workspace-labels'

export type XpertFilterEnum = XpertToolsetCategoryEnum | XpertTypeEnum

@Component({
  standalone: true,
  imports: [
    ...ZardMenuImports,
    ZardBadgeComponent,
    ZardDividerComponent,
    ZardIconComponent,
    ZardButtonComponent,
    XpI18nPipe,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    RouterModule,
    TranslateModule,
    ...ZardTooltipImports,

    XpCommonModule,
    ZardSearchInputComponent,
    TagFilterComponent,
    TagCatalogStatusComponent,
    XpertWorkspaceWelcomeComponent
  ],
  selector: 'xp-xpert-home',
  templateUrl: './home.component.html',
  host: { class: 'relative flex min-h-0 min-w-0 w-full flex-col overflow-auto bg-background-body' },
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertWorkspaceHomeComponent {
  readonly store = inject(Store)
  readonly router = inject(Router)
  readonly route = inject(ActivatedRoute)
  readonly #dialog = inject(Dialog)
  readonly #toastr = inject(ToastrService)
  readonly #translate = inject(TranslateService)
  readonly workspaceService = inject(XpertWorkspaceService)
  readonly xpertService = inject(XpertAPIService)
  readonly toolsetService = inject(XpertToolsetService)
  // Xpert's tags
  readonly xpertTags = injectTags(TagCategoryEnum.XPERT)
  readonly promptTags = injectTags('prompt_workflow')
  readonly me = injectUser()
  readonly confirmUnique = injectConfirmUnique()
  readonly paramId = injectParams('id')
  readonly selectedWorkspace = injectWorkspace()

  readonly copy = workspaceText
  readonly activeSection = computed(() =>
    this.section() === 'files' ? library : (categories.find((entry) => entry.path === this.section()) ?? overview)
  )
  readonly search = viewChild('search', { read: ElementRef<HTMLElement> })

  @HostListener('document:keydown', ['$event'])
  onShortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
    const input = this.search()?.nativeElement.querySelector('input')
    if (input && !this.#dialog.openDialogs?.length) {
      event.preventDefault()
      input.focus()
      input.select()
    }
  }

  readonly contentContainer = viewChild('contentContainer', { read: ElementRef })

  readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
      startWith(this.router.url)
    ),
    { initialValue: this.router.url }
  )
  readonly isStandaloneWorkspaceRoute = computed(() =>
    /\/(?:bosi-connectors|bosi-skills|bosi-knowledges|settings)(?:\/|$)/.test(this.currentUrl())
  )
  readonly isMarketplaceWorkspaceRoute = computed(() =>
    /\/xpert\/w\/[^/]+\/bosi-(?:connectors|skills)(?:\/|$)/.test(this.currentUrl())
  )

  readonly loading = signal(true)
  readonly loadingDefaultWorkspace = signal(true)
  #createdWorkspaceId: string | null = null
  readonly workspaces = toSignal(
    this.workspaceService.getAllMy({ order: { updatedAt: OrderTypeEnum.DESC } }, { purpose: 'authoring' }).pipe(
      map(({ items }) => items),
      tap((items) => {
        this.loading.set(false)
        // Route only after the refreshed authoring list includes the newly created workspace.
        if (this.#createdWorkspaceId) {
          const created = items.find((item) => item.id === this.#createdWorkspaceId)
          this.#createdWorkspaceId = null
          if (created) this.selectWorkspace(created)
        }
      })
    ),
    { initialValue: null }
  )
  readonly workspace = computed(() => {
    const id = this.paramId() || this.selectedWorkspace()?.id
    return this.workspaces()?.find((workspace) => workspace.id === id)
  })
  readonly isTenantSharedWorkspace = computed(() => this.workspaceService.isTenantShared(this.workspace()))
  readonly canWriteWorkspace = computed(() => !!this.workspace() && this.workspaceService.canWrite(this.workspace()))
  readonly canViewDataSources = toSignal(
    this.store.userRolePermissions$.pipe(
      map((permissions) => !!permissions?.some((p) => p.permission === PermissionsEnum.DATA_SOURCE_VIEW && p.enabled))
    ),
    { initialValue: false }
  )
  readonly canManageWorkspace = computed(() => !!this.workspace() && this.workspaceService.canManage(this.workspace()))
  readonly defaultWorkspace = signal<IXpertWorkspace | null>(null)
  readonly defaultWorkspaceId = computed(() => this.defaultWorkspace()?.id ?? null)
  readonly settingDefaultWorkspaceId = signal<string | null>(null)

  readonly refresh$ = new BehaviorSubject<void>(null)
  #defaultWorkspaceQueryVersion = 0

  // Derive filters from the active child route on both initial load and navigation.
  readonly section = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      tap((event) => {
        if (!event) return
        this.tags.set([])
        this.searchControl.reset('')
      }),
      map(() => this.route.snapshot.firstChild?.routeConfig?.path ?? '')
    ),
    { requireSync: true }
  )
  readonly type = computed<XpertFilterEnum | 'prompt_workflow' | null>(() => {
    switch (this.section()) {
      case 'xperts':
        return XpertTypeEnum.Agent
      case 'builtin':
        return XpertToolsetCategoryEnum.BUILTIN
      case 'mcp':
        return XpertToolsetCategoryEnum.MCP
      case 'custom':
        return XpertToolsetCategoryEnum.API
      case 'prompt-workflows':
        return 'prompt_workflow'
      default:
        return null
    }
  })

  // TagFilter's state
  readonly tags = model<ITag[]>([])

  // Builtin tool's tags
  readonly toolTags = toSignal(
    this.toolsetService.getAllTags().pipe(
      map((toolTags) =>
        toolTags.map(
          (_) =>
            ({
              ..._,
              id: `toolset/${_.name}`,
              category: 'toolset'
            }) as unknown as ITag
        )
      )
    )
  )

  readonly isAll = computed(() => this.section() === '')
  readonly isXperts = computed(() => this.isAll() || this.type() === XpertTypeEnum.Agent)
  readonly isTools = computed(() => this.type() === XpertToolsetCategoryEnum.API)
  readonly isBuiltinTools = computed(() => this.type() === XpertToolsetCategoryEnum.BUILTIN)

  readonly allTags = computed(() => {
    if (this.isAll()) {
      return concat(this.xpertTags(), this.toolTags())
    } else if (this.type() === 'prompt_workflow') {
      return this.promptTags()
    } else if (this.isXperts()) {
      return this.xpertTags()
    } else if (this.isBuiltinTools()) {
      return this.toolTags()
    } else if (this.isTools()) {
      return this.toolTags()
    }
    return []
  })

  readonly searchControl = new FormControl()
  readonly searchText = toSignal(this.searchControl.valueChanges.pipe(debounceTime(300), startWith('')))
  readonly connectorSearchQuery = signal('')

  // Search for workspaces
  readonly searchWorkspace = model<string>('')
  readonly #debouncedSearchWs = debouncedSignal(this.searchWorkspace, 300)
  readonly filteredWorkspaces = computed(() => {
    const searchText = this.#debouncedSearchWs().toLowerCase()
    return this.workspaces()?.filter((ws) => ws.name.toLowerCase().includes(searchText))
  })

  readonly inDevelopmentOpen = signal(false)

  constructor() {
    effect(() => {
      if (this.section() === 'connectors') this.connectorSearchQuery.set(this.searchText() ?? '')
    })
    effect(
      () => {
        const workspaces = this.workspaces()
        if (workspaces === null) {
          return
        }

        void this.loadDefaultWorkspace()
      },
      { allowSignalWrites: true }
    )

    effect(() => {
      if (!this.isAll() && this.tags()?.[0]) {
        this.searchControl.setValue(this.tags()[0].name)
      }
    })

    effect(() => {
      const workspaces = this.workspaces()
      const selectedWorkspace = this.selectedWorkspace()
      const routeWorkspaceId = this.paramId()

      if (!workspaces?.length) {
        return
      }

      const routedWorkspace = routeWorkspaceId
        ? (workspaces.find((workspace) => workspace.id === routeWorkspaceId) ?? null)
        : null
      const matchedSelectedWorkspace = selectedWorkspace
        ? (workspaces.find((workspace) => workspace.id === selectedWorkspace.id) ?? null)
        : null

      if (routedWorkspace) {
        if (matchedSelectedWorkspace?.id !== routedWorkspace.id) {
          this.store.setWorkspace(routedWorkspace)
        }
        return
      }

      if (matchedSelectedWorkspace) {
        if (routeWorkspaceId !== matchedSelectedWorkspace.id) {
          void this.syncWorkspaceRoute(matchedSelectedWorkspace)
        }
        return
      }

      const fallbackWorkspace = workspaces[0]
      if (!fallbackWorkspace) {
        return
      }

      this.store.setWorkspace(fallbackWorkspace)
      void this.syncWorkspaceRoute(fallbackWorkspace)
    })
  }

  selectWorkspace(ws: IXpertWorkspace) {
    this.searchWorkspace.set('')
    void this.router.navigate(['/xpert/w/', ws.id])
  }

  newWorkspace() {
    this.confirmUnique(
      {
        title: this.#translate.instant('XP.Xpert.NewWorkspace', { Default: 'New Workspace' })
      },
      (name: string) => {
        this.loading.set(true)
        return this.workspaceService.create({ name })
      }
    ).subscribe({
      next: (workspace) => {
        this.loading.set(false)
        this.#createdWorkspaceId = workspace.id
        this.workspaceService.refresh()
        this.#toastr.success(`XP.Messages.CreatedSuccessfully`, { Default: 'Created Successfully!' })
      },
      error: (error) => {
        this.loading.set(false)
        this.#toastr.error(getErrorMessage(error))
      }
    })
  }

  refresh() {
    this.refresh$.next()
  }

  async loadDefaultWorkspace() {
    const version = ++this.#defaultWorkspaceQueryVersion
    this.loadingDefaultWorkspace.set(true)

    try {
      const workspace = await firstValueFrom(this.workspaceService.getMyDefault({ purpose: 'authoring' }))
      if (version !== this.#defaultWorkspaceQueryVersion) {
        return
      }

      this.defaultWorkspace.set(workspace)
    } catch {
      if (version !== this.#defaultWorkspaceQueryVersion) {
        return
      }

      this.defaultWorkspace.set(null)
    } finally {
      if (version === this.#defaultWorkspaceQueryVersion) {
        this.loadingDefaultWorkspace.set(false)
      }
    }
  }

  async setDefaultWorkspace(event: Event, workspace: IXpertWorkspace) {
    event.stopPropagation()

    if (
      !workspace?.id ||
      this.defaultWorkspaceId() === workspace.id ||
      this.settingDefaultWorkspaceId() === workspace.id
    ) {
      return
    }

    this.settingDefaultWorkspaceId.set(workspace.id)

    try {
      const defaultWorkspace = await firstValueFrom(this.workspaceService.setMyDefault(workspace.id))
      this.defaultWorkspace.set(defaultWorkspace)
      this.#toastr.success(
        this.#translate.instant('XP.Xpert.DefaultWorkspaceUpdated', {
          Default: 'Default workspace updated'
        })
      )
    } catch (error) {
      this.#toastr.error(getErrorMessage(error))
    } finally {
      if (this.settingDefaultWorkspaceId() === workspace.id) {
        this.settingDefaultWorkspaceId.set(null)
      }
    }
  }

  readonly openSettings = injectWorkspaceSettings(this.workspace)

  openCustomConnectors() {
    const workspaceId = this.workspace()?.id
    if (!workspaceId) {
      return
    }

    this.#dialog.open(CustomConnectorsDialogComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)',
      disableClose: true,
      data: {
        workspaceId,
        canManage: this.canManageWorkspace()
      }
    })
  }

  private async syncWorkspaceRoute(workspace: IXpertWorkspace) {
    const urlTree = this.router.parseUrl(this.router.url)
    const primarySegments = urlTree.root.children['primary']?.segments.map((segment) => segment.path) ?? []

    if (primarySegments[0] !== 'xpert' || primarySegments[1] !== 'w') {
      return
    }

    const requestedSection = urlTree.queryParams['section']
    const routeSegment =
      requestedSection === 'skills'
        ? 'bosi-skills'
        : requestedSection === 'knowledges'
          ? 'bosi-knowledges'
          : requestedSection === 'connectors'
            ? 'bosi-connectors'
            : requestedSection === 'files' || requestedSection === 'settings'
              ? requestedSection
              : null
    const nextSegments =
      primarySegments.length >= 3
        ? ['xpert', 'w', workspace.id, ...primarySegments.slice(3)]
        : ['xpert', 'w', workspace.id, ...(routeSegment ? [routeSegment] : [])]

    await this.router.navigate(nextSegments, {
      queryParams: Object.fromEntries(Object.entries(urlTree.queryParams).filter(([key]) => key !== 'section')),
      fragment: urlTree.fragment ?? undefined
    })
  }
}
