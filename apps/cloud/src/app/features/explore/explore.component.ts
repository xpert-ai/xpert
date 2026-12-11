import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router } from '@angular/router'
import { AiFeatureEnum, IXpertWorkspace, Store, XpertWorkspaceService } from '@cloud/app/@core'
import { linkedModel } from '@xpert-ai/headless-ui'
import {
  ZardButtonComponent,
  ZardIconComponent,
  ZardInputDirective,
  ZardInputGroupComponent,
  ZardMenuImports
} from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { injectQueryParams } from 'ngxtension/inject-query-params'
import { firstValueFrom } from 'rxjs'
import { ExploreAgentSquareComponent } from './agent-square/agent-square.component'
import { DEFAULT_EXPLORE_TAB, normalizeExploreTab, type ExploreTab } from './explore-route-state'
import { ExploreSkillsComponent } from './skills/skills.component'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { ExploreScopeComponent } from './explore-scope.component'

type ExploreMode = 'square' | 'mine'

const DEFAULT_MODE: ExploreMode = 'square'

@Component({
  standalone: true,
  selector: 'xp-explore',
  imports: [
    CommonModule,
    FormsModule,
    TranslateModule,
    ZardButtonComponent,
    ZardIconComponent,
    ZardInputDirective,
    ZardInputGroupComponent,
    ...ZardMenuImports,
    ExploreScopeComponent,
    ExploreAgentSquareComponent,
    ExploreSkillsComponent
  ],
  templateUrl: './explore.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-full w-full flex-col overflow-auto bg-(--background)'
  }
})
export class ExploreComponent {
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly #store = inject(Store)
  readonly #workspaceService = inject(XpertWorkspaceService)
  readonly #scope = inject(ApplicationScopeService)
  #workspaceVersion = 0

  readonly #queryMode = injectQueryParams<string>('mode')
  readonly #queryTab = injectQueryParams<string>('tab')
  readonly #querySearch = injectQueryParams('search')

  readonly defaultWorkspace = signal<IXpertWorkspace | null>(null)
  readonly installedSkillsCount = signal(0)
  readonly installFromRepositoryNonce = signal(0)
  readonly featureContextHydrated = toSignal(this.#store.featureContextHydrated$, {
    initialValue: this.#store.featureContextHydrated
  })
  readonly agentMarketplaceEnabled = computed(
    () =>
      this.featureContextHydrated() === true && this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT_MARKETPLACE)
  )

  readonly mode = linkedModel<ExploreMode>({
    initialValue: DEFAULT_MODE,
    compute: () => normalizeMode(this.#queryMode()),
    update: (mode) => {
      this.navigate({
        mode: mode === DEFAULT_MODE ? null : mode
      })
    }
  })

  readonly tab = linkedModel<ExploreTab>({
    initialValue: DEFAULT_EXPLORE_TAB,
    compute: () => normalizeExploreTab(this.#queryTab(), this.agentMarketplaceEnabled()),
    update: (tab) => {
      this.navigate({
        tab: tab === DEFAULT_EXPLORE_TAB ? null : tab
      })
    }
  })

  readonly search = linkedModel<string>({
    initialValue: '',
    compute: () => this.#querySearch() ?? '',
    update: (search) => {
      const value = search.trim()
      this.navigate({
        search: value || null
      })
    }
  })

  constructor() {
    effect(() => {
      this.#scope.key()
      untracked(() => {
        void this.loadDefaultWorkspace()
      })
    })
    if (this.#queryTab() === 'connectors') {
      queueMicrotask(() => this.openConnectorManagement())
    }
  }

  setTab(tab: ExploreTab) {
    if (tab === 'agent-square' && !this.agentMarketplaceEnabled()) {
      return
    }

    if (tab === 'connectors') {
      this.openConnectorManagement()
      return
    }

    if (tab === 'skills') {
      this.mode.set(DEFAULT_MODE)
    }

    this.tab.set(tab)
  }

  clearSearch() {
    this.search.set('')
  }

  openSkillManagement() {
    const workspaceId = this.defaultWorkspace()?.id
    void this.#router.navigate(
      workspaceId ? ['/xpert/w', workspaceId, 'clawxpert-skills'] : ['/xpert/w'],
      workspaceId ? undefined : { queryParams: { section: 'skills' } }
    )
  }

  openConnectorManagement() {
    const workspaceId = this.defaultWorkspace()?.id
    void this.#router.navigate(
      workspaceId ? ['/xpert/w', workspaceId, 'clawxpert-connectors'] : ['/xpert/w'],
      workspaceId ? undefined : { queryParams: { section: 'connectors' } }
    )
  }

  openSkillSquare() {
    this.mode.set(DEFAULT_MODE)
    this.tab.set('skills')
  }

  openInstallFromRepository() {
    this.openSkillSquare()
    this.installFromRepositoryNonce.update((value) => value + 1)
  }

  async loadDefaultWorkspace() {
    const version = ++this.#workspaceVersion
    this.defaultWorkspace.set(null)
    try {
      const workspace = await firstValueFrom(this.#workspaceService.getMyDefault({ purpose: 'authoring' }))
      if (version === this.#workspaceVersion) this.defaultWorkspace.set(workspace)
    } catch {
      if (version === this.#workspaceVersion) this.defaultWorkspace.set(null)
    }
  }

  private navigate(queryParams: Record<string, string | null>) {
    this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }
}

function normalizeMode(value: string | null | undefined): ExploreMode {
  return value === 'mine' ? 'mine' : DEFAULT_MODE
}
