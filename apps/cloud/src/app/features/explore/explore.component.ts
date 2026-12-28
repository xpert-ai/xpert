import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core'
import { rxResource, toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { AiFeatureEnum, Store, XpertWorkspaceService } from '@cloud/app/@core'
import { RequestScopeLevel } from '@xpert-ai/contracts'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import {
  linkedModel,
  ZardButtonComponent,
  ZardIconComponent,
  ZardMenuImports,
  ZardSearchInputComponent
} from '@xpert-ai/headless-ui'
import { map } from 'rxjs'
import { injectQueryParams } from 'ngxtension/inject-query-params'
import { ExploreApplicationsComponent } from './applications/explore-applications.component'
import { ExploreAgentSquareComponent } from './agent-square/agent-square.component'
import { exploreLinks, exploreSection } from './explore-navigation'
import { ExploreNavigationComponent } from './explore-navigation.component'
import { ExploreScopeComponent } from './explore-scope.component'
import { ExploreConnectorsComponent } from './connectors/connectors.component'
import { ExploreSkillsComponent } from './skills/skills.component'
import { SkillCatalogHostComponent } from './skills/skill-catalog-host.component'

@Component({
  standalone: true,
  selector: 'xp-explore',
  imports: [
    FormsModule,
    RouterLink,
    TranslateModule,
    ZardButtonComponent,
    ZardIconComponent,
    ZardSearchInputComponent,
    ...ZardMenuImports,
    ExploreNavigationComponent,
    ExploreScopeComponent,
    ExploreAgentSquareComponent,
    ExploreApplicationsComponent,
    ExploreSkillsComponent,
    SkillCatalogHostComponent,
    ExploreConnectorsComponent
  ],
  templateUrl: './explore.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background text-foreground'
  }
})
export class ExploreComponent {
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly #store = inject(Store)
  readonly #workspaceService = inject(XpertWorkspaceService)
  readonly #scope = inject(ApplicationScopeService)
  readonly #queryMode = injectQueryParams('mode')
  readonly #queryTab = injectQueryParams('tab')
  readonly installationScope = injectQueryParams('installationScope')
  readonly #queryCatalog = injectQueryParams('catalog')
  readonly #querySearch = injectQueryParams('search')
  readonly #queryWorkspace = injectQueryParams('workspaceId')
  readonly installedSkillsCount = signal(0)
  readonly installFromRepositoryNonce = signal(0)
  readonly featureContextHydrated = toSignal(this.#store.featureContextHydrated$, {
    initialValue: this.#store.featureContextHydrated
  })
  readonly selectedOrganizationId = computed(() => {
    const activeScope = this.#scope.activeScope()
    return activeScope.level === RequestScopeLevel.ORGANIZATION ? activeScope.organizationId : null
  })
  readonly agentMarketplaceEnabled = computed(
    () =>
      this.featureContextHydrated() === true && this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT_MARKETPLACE)
  )
  readonly section = computed(() =>
    exploreSection(this.#queryTab(), this.#queryCatalog(), this.agentMarketplaceEnabled())
  )
  readonly agentSquareSection = computed(() => {
    const section = this.section()
    return section === 'all' || section === 'experts' || section === 'templates'
  })
  // A bookmarked connector catalog may target a different authorized workspace.
  readonly connectorWorkspaceId = computed(() => (this.section() === 'connectors' ? this.#queryWorkspace() : null))
  readonly workspace = rxResource({
    // Keep one workspace resource across tab changes. The tab hosts stay mounted
    // after their first activation, so a section switch must not clear their
    // inputs and recreate an already initialized remote component.
    params: () => ({
      scope: this.#scope.key(),
      workspaceId: this.connectorWorkspaceId()
    }),
    stream: ({ params }) =>
      params.workspaceId
        ? this.#workspaceService
            .getAllMy({}, { purpose: 'authoring' })
            .pipe(map(({ items }) => items.find((item) => item.id === params.workspaceId) ?? null))
        : this.#workspaceService.getMyDefault({ purpose: 'authoring' })
  })
  readonly workspaceTarget = computed(() => (this.workspace.hasValue() ? this.workspace.value() : null))
  // Reset scoped setup progress and pending callbacks when switching organization.
  readonly applicationScope = this.#scope.key
  readonly tenant = this.#scope.isTenant
  readonly link = computed(() => exploreLinks[this.section()])
  readonly mode = computed(() => (this.#queryMode() === 'mine' ? 'mine' : 'square'))
  readonly search = linkedModel<string>({
    initialValue: '',
    compute: () => this.#querySearch() ?? '',
    update: (search) => this.navigate({ search: search.trim() || null })
  })

  constructor() {
    effect(() => {
      if (this.section() !== 'skills') this.installFromRepositoryNonce.set(0)
    })
  }

  clearSearch() {
    this.navigate({ search: null })
  }

  openSkillManagement() {
    const workspaceId = this.workspaceTarget()?.id
    void this.#router.navigate(
      workspaceId ? ['/xpert/w', workspaceId, 'bosi-skills'] : ['/xpert/w'],
      workspaceId ? undefined : { queryParams: { section: 'skills' } }
    )
  }

  openInstallFromRepository() {
    this.navigate({ mode: null })
    this.installFromRepositoryNonce.update((value) => value + 1)
  }

  private navigate(queryParams: Record<string, string | null>) {
    void this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }
}
