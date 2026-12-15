import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal
} from '@angular/core'
import { rxResource } from '@angular/core/rxjs-interop'
import { Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { Subject, exhaustMap, map, startWith, take } from 'rxjs'
import {
  type ISkillMarketFeaturedSkill,
  type ISkillRepositoryIndex,
  type IXpertWorkspace,
  SkillRepositoryIndexService,
  XpertConnectorService,
  XpertTemplateService
} from '@cloud/app/@core'
import { injectLanguage } from '@cloud/app/@core/providers/translate'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { ExploreResourceListComponent } from './resource-list.component'
import { ZardButtonComponent, ZardIconComponent, ZardMenuImports } from '@xpert-ai/headless-ui'
import { injectSkillActions } from '../skills/skill-actions'
import { skillDisplayDescription, skillDisplayTitle } from '../skills/skill.utils'
import { connectorResource } from '../connectors/connector-resource'
import { interleave, type ResourceRow } from './resources'

const INITIAL_ROWS = 12
const SKILL_PAGE_SIZE = 24

@Component({
  selector: 'xp-explore-directory',
  standalone: true,
  imports: [TranslateModule, ExploreResourceListComponent, ZardButtonComponent, ZardIconComponent, ...ZardMenuImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './directory.component.html'
})
export class ExploreDirectoryComponent {
  readonly search = input.required<string>()
  readonly workspace = input.required<IXpertWorkspace | null>()
  readonly groups = input.required<ResourceRow[][]>()
  readonly loading = input.required<boolean>()
  readonly failed = input.required<boolean>()
  readonly moreExperts = input.required<boolean>()
  readonly nextExperts = output<void>()
  readonly retryCatalog = output<void>()

  readonly #scope = inject(ApplicationScopeService)
  readonly #language = injectLanguage()
  readonly #router = inject(Router)
  readonly #templates = inject(XpertTemplateService)
  readonly #index = inject(SkillRepositoryIndexService)
  readonly #connectorService = inject(XpertConnectorService)
  readonly #actions = injectSkillActions(this.workspace)
  readonly #moreSkills = new Subject<void>()
  readonly #organization = computed(() => (this.#scope.isTenant() ? undefined : this.#scope.key()))
  readonly #query = computed(() => this.search().trim().toLocaleLowerCase())
  readonly visibleCount = linkedSignal(() => {
    this.#query()
    this.#scope.key()
    return INITIAL_ROWS
  })
  readonly featured = rxResource({
    params: () => this.#organization(),
    stream: () => this.#templates.getSkillsMarket().pipe(map((market) => market.featured))
  })
  readonly skills = rxResource({
    params: () => (this.#organization() ? { scope: this.#organization(), query: this.#query() } : undefined),
    stream: ({ params }) => {
      const items: ISkillRepositoryIndex[] = []
      return this.#moreSkills.pipe(
        startWith(undefined),
        exhaustMap(() =>
          this.#index.getMarketplace({ skip: items.length, take: SKILL_PAGE_SIZE }, params.query).pipe(take(1))
        ),
        map((page) => {
          items.push(...page.items)
          return { items: [...items], more: page.items.length > 0 && items.length < page.total }
        })
      )
    }
  })
  readonly connectors = rxResource({
    params: () => (this.#organization() ? this.workspace()?.id : undefined),
    stream: ({ params }) => this.#connectorService.scopedDefinitions('workspace', params)
  })

  readonly skillRows = computed(() => {
    const rows = new Map<string, ResourceRow>()
    const add = (skill: ISkillRepositoryIndex, featured?: ISkillMarketFeaturedSkill) => {
      const title = skillDisplayTitle(skill, featured)
      const description = skillDisplayDescription(skill, featured) || ''
      const key = skill.id || skill.skillId
      if (rows.has(key)) return
      if (featured && !this.matches([title, description, skill.name, skill.skillId])) return
      rows.set(key, {
        key: 'skill-' + key,
        kind: 'skills',
        title,
        description,
        fallback: 'huge-file-text',
        action: 'XP.Explore.Directory.Details',
        run: () => this.#actions.openSkillDetail(skill, featured)
      })
    }
    if (this.featured.hasValue()) this.featured.value().forEach((entry) => add(entry.skill, entry))
    if (this.skills.hasValue()) this.skills.value().items.forEach((skill) => add(skill))
    return [...rows.values()]
  })

  readonly connectorRows = computed(() => {
    if (!this.workspace()?.id || !this.connectors.hasValue()) return []
    return this.connectors.value().flatMap((definition): ResourceRow[] => {
      const row = connectorResource(definition, this.#language())
      if (!this.matches([row.title, row.description, definition.provider])) return []
      return [
        {
          ...row,
          action: 'XP.Explore.Directory.Connector',
          run: () =>
            void this.#router.navigate(['/explore'], {
              queryParams: { tab: 'connectors', search: definition.provider }
            })
        }
      ]
    })
  })

  readonly sortOptions = ['match', 'name'] as const
  readonly sort = signal<(typeof this.sortOptions)[number]>('match')
  readonly rows = computed(() => {
    const merged = interleave([...this.groups(), this.skillRows(), this.connectorRows()])
    if (this.sort() === 'name') {
      const collator = new Intl.Collator(this.#language(), { numeric: true, sensitivity: 'base' })
      merged.sort((left, right) => collator.compare(left.title, right.title))
    }
    return merged
  })
  // Wait for the first batch so an arriving source cannot move a different action under the pointer.
  readonly visibleRows = computed(() =>
    this.busy() && this.visibleCount() === INITIAL_ROWS ? [] : this.rows().slice(0, this.visibleCount())
  )
  readonly busy = computed(
    () => this.loading() || this.featured.isLoading() || this.skills.isLoading() || this.connectors.isLoading()
  )
  readonly partial = computed(
    () => this.failed() || this.featured.error() || this.skills.error() || this.connectors.error()
  )
  readonly hasMore = computed(
    () =>
      this.rows().length > this.visibleCount() ||
      this.moreExperts() ||
      (this.skills.hasValue() && this.skills.value().more)
  )

  private matches(values: (string | null | undefined)[]) {
    return values.join(' ').toLocaleLowerCase().includes(this.#query())
  }

  loadMore() {
    if (this.busy()) return
    this.visibleCount.update((count) => count + INITIAL_ROWS)
    if (this.visibleCount() < this.rows().length) return
    if (this.moreExperts()) this.nextExperts.emit()
    if (this.skills.hasValue() && this.skills.value().more) this.#moreSkills.next()
  }

  retry() {
    if (this.failed()) this.retryCatalog.emit()
    if (this.featured.error()) this.featured.reload()
    if (this.skills.error()) this.skills.reload()
    if (this.connectors.error()) this.connectors.reload()
  }
}
