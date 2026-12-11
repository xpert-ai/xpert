import { Dialog } from '@angular/cdk/dialog'
import { DragDropModule } from '@angular/cdk/drag-drop'
import { CdkMenuModule } from '@angular/cdk/menu'
import { OverlayModule } from '@angular/cdk/overlay'
import { CommonModule } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  model,
  signal,
  viewChild
} from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, IsActiveMatchOptions, NavigationEnd, Router, RouterModule } from '@angular/router'
import { XpertEnvironmentManageComponent } from '@cloud/app/@shared/environment'
import { injectWorkspace, Store } from '@cloud/app/@core/state'
import {
  ZardIconComponent,
  injectConfirmUnique,
  XpCommonModule,
  ZardSearchInputComponent,
  DisplayBehaviour,
  debouncedSignal,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'

import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { TagFilterComponent } from 'apps/cloud/src/app/@shared/tag'
import { concat } from 'lodash-es'
import { NGXLogger } from 'ngx-logger'
import { injectParams } from 'ngxtension/inject-params'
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
import { AppService } from '../../../../app.service'
import { XpertWorkspaceSettingsComponent } from '../settings/settings.component'
import { XpertWorkspaceWelcomeComponent } from '../welcome/welcome.component'

import { CustomConnectorsDialogComponent } from '../connectors/custom-connectors-dialog.component'
import { TagCatalogStatusComponent } from '../../../../@shared/tag/catalog-status/tag-catalog-status.component'

export type XpertFilterEnum = XpertToolsetCategoryEnum | XpertTypeEnum

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    RouterModule,
    DragDropModule,
    CdkMenuModule,
    OverlayModule,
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
  styleUrl: 'home.component.scss',
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertWorkspaceHomeComponent {
  DisplayBehaviour = DisplayBehaviour
  readonly homeRouteMatchOptions: IsActiveMatchOptions = {
    paths: 'exact',
    queryParams: 'ignored',
    matrixParams: 'ignored',
    fragment: 'ignored'
  }

  readonly store = inject(Store)
  readonly appService = inject(AppService)
  readonly router = inject(Router)
  readonly route = inject(ActivatedRoute)
  readonly logger = inject(NGXLogger)
  readonly #dialog = inject(Dialog)
  // readonly #dialog = inject(ZardDialogService)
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

  readonly contentContainer = viewChild('contentContainer', { read: ElementRef })

  readonly isMobile = this.appService.isMobile
  readonly lang = this.appService.lang
  readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
      startWith(this.router.url)
    ),
    { initialValue: this.router.url }
  )
  readonly isStandaloneWorkspaceRoute = computed(() =>
    /\/(?:clawxpert-connectors|clawxpert-skills|files|clawxpert-knowledges|settings)(?:\/|$)/.test(this.currentUrl())
  )
  readonly isMarketplaceWorkspaceRoute = computed(() =>
    /\/xpert\/w\/[^/]+\/clawxpert-(?:connectors|skills)(?:\/|$)/.test(this.currentUrl())
  )

  readonly loading = signal(true)
  readonly loadingDefaultWorkspace = signal(true)
  readonly workspaces = toSignal(
    this.workspaceService.getAllMy({ order: { updatedAt: OrderTypeEnum.DESC } }, { purpose: 'authoring' }).pipe(
      map(({ items }) => items),
      tap(() => this.loading.set(false))
    ),
    { initialValue: null }
  )
  readonly workspace = computed(() => this.workspaces()?.find((_) => _.id === this.selectedWorkspace()?.id), {
    equal: (a, b) => a?.id === b?.id
  })
  readonly isTenantSharedWorkspace = computed(() => this.workspaceService.isTenantShared(this.workspace()))
  readonly canWriteWorkspace = computed(() => this.workspaceService.canWrite(this.workspace()))
  readonly canManageWorkspace = computed(() => this.workspaceService.canManage(this.workspace()))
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
      if (this.tags()?.[0]) {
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
    this.router.navigate(['/xpert/w/', ws.id])
    this.store.setWorkspace(ws)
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
        this.workspaceService.refresh()
        this.selectWorkspace(workspace)
        // this.selectedWorkspaces.set([workspace.id])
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

  openSettings() {
    if (!this.canManageWorkspace()) {
      return
    }

    this.#dialog
      .open(XpertWorkspaceSettingsComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          id: this.selectedWorkspace()?.id
        }
      })
      .closed.subscribe((event) => {
        if (event === 'deleted' || event === 'archived') {
          this.workspaceService.refresh()
          this.router.navigate(['/xpert/w'])
        }
      })
  }

  openEnvs() {
    if (!this.canWriteWorkspace()) {
      return
    }

    this.#dialog
      .open(XpertEnvironmentManageComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          workspaceId: this.selectedWorkspace()?.id
        }
      })
      .closed.subscribe({
        next: () => {
          //
        }
      })
  }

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
        ? 'clawxpert-skills'
        : requestedSection === 'knowledges'
          ? 'clawxpert-knowledges'
          : requestedSection === 'connectors'
            ? 'clawxpert-connectors'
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
