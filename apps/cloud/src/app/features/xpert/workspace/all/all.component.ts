import { BreakpointObserver } from '@angular/cdk/layout'
import { FormsModule } from '@angular/forms'
import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, HostListener, inject, linkedSignal, signal } from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import { RouterModule } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { getXpertWorkspaceVisibility, IUser } from '@xpert-ai/contracts'
import {
  XpI18nPipe,
  ZardButtonComponent,
  ZardIconComponent,
  ZardBadgeComponent,
  ZardCardComponent,
  ZardDividerComponent,
  ZardEmptyComponent,
  ZardLoaderComponent,
  ZardMenuImports,
  ZardTableImports,
  ZardSelectImports,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'
import { catchError, map, of, startWith, switchMap } from 'rxjs'
import { DateRelativePipe } from '../../../../@core/providers/date'
import { EmojiAvatarComponent } from '../../../../@shared/avatar'
import { UserPipe } from '../../../../@shared/pipes/created-by.pipe'
import { UserAvatarComponent } from '../../../../@shared/user/avatar/avatar.component'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import {
  categories,
  creation,
  tools,
  connections,
  library,
  ResourceSection,
  sections,
  workspaceText
} from '../workspace-labels'
import { WorkspaceLaunch } from '../workspace-launch'
import { injectCatalog } from './catalog'
import { filterResources, keyOf, linkedResources, WorkspaceResource } from './resources'
import { RelationViewComponent } from './relation-view.component'

@Component({
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FormsModule,
    TranslateModule,
    XpI18nPipe,
    ZardButtonComponent,
    ZardIconComponent,
    ZardBadgeComponent,
    ZardCardComponent,
    ZardDividerComponent,
    ZardEmptyComponent,
    ZardLoaderComponent,
    ...ZardMenuImports,
    ...ZardTableImports,
    ...ZardSelectImports,
    ...ZardTooltipImports,
    DateRelativePipe,
    EmojiAvatarComponent,
    UserPipe,
    UserAvatarComponent,
    RelationViewComponent
  ],
  selector: 'xpert-workspace-all',
  templateUrl: './all.component.html',
  host: { class: 'relative flex min-h-0 flex-1 overflow-hidden bg-background text-foreground' },
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertWorkspaceAllComponent {
  readonly home = inject(XpertWorkspaceHomeComponent)
  readonly workspace = this.home.workspace
  readonly id = computed(() => this.workspace()?.id)
  readonly copy = workspaceText
  readonly sections = sections
  readonly categories = categories
  readonly shortcuts = creation
  readonly moreLinks = [...tools, ...connections, library]
  readonly shortcutIconColors = {
    xperts: 'text-info',
    knowledges: 'text-text-warning',
    skills: 'text-text-success',
    'prompt-workflows': 'text-chart-3',
    builtin: 'text-text-accent-secondary',
    mcp: 'text-text-accent',
    custom: 'text-[color-mix(in_oklab,var(--info),var(--chart-2))]',
    connectors: 'text-chart-2',
    database: 'text-[color-mix(in_oklch,var(--accent-foreground),var(--chart-1))] dark:text-chart-4',
    files: 'text-chart-1 dark:text-chart-5'
  } satisfies Record<ResourceSection | typeof library.path, string>
  readonly newItems = computed(() => [
    ...creation,
    ...categories.filter(
      (entry) =>
        entry.path === 'mcp' || entry.path === 'custom' || (entry.path === 'database' && this.home.canViewDataSources())
    )
  ])
  readonly covers = ['assistant', 'knowledge', 'skill']
  readonly keyOf = keyOf
  readonly scope = computed(() =>
    this.home.isTenantSharedWorkspace()
      ? this.copy.tenant
      : getXpertWorkspaceVisibility(this.workspace()) === 'organization-shared'
        ? this.copy.shared
        : this.copy.private
  )
  readonly memberData = toSignal(
    toObservable(this.workspace).pipe(
      switchMap((ws) =>
        ws?.id && this.home.workspaceService.canManage(ws)
          ? this.home.workspaceService.getOneById(ws.id, { relations: ['owner', 'members'] }).pipe(
              catchError(() => of(ws)),
              startWith(ws)
            )
          : of(ws)
      ),
      map((ws) => ({
        id: ws?.id,
        members: [
          ...new Map(
            [ws?.owner, ...(ws?.members ?? [])]
              .filter((member): member is IUser => !!member?.id)
              .map((member) => [member.id, member])
          ).values()
        ]
      }))
    )
  )
  readonly members = computed(() => (this.memberData()?.id === this.id() ? (this.memberData()?.members ?? []) : []))
  readonly catalog = injectCatalog()
  readonly rows = computed(() => (this.catalog().id === this.id() ? this.catalog().rows : []))
  readonly recent = computed(() => this.rows().filter((row) => row.updatedAt && row.section !== 'connectors'))
  readonly offset = linkedSignal({ source: this.recent, computation: () => 0 })
  readonly cards = computed(() => this.recent().slice(this.offset(), this.offset() + 3))
  readonly section = linkedSignal<string, ResourceSection | null>({ source: this.id, computation: () => null })
  readonly mine = linkedSignal({ source: this.id, computation: () => false })
  readonly descending = signal(true)
  readonly availableTags = computed(() => [
    ...new Set(
      [...this.home.allTags().map((tag) => tag?.name), ...this.rows().flatMap((row) => row.tags ?? [])].filter(Boolean)
    )
  ])
  readonly tags = linkedSignal<string, string[]>({ source: this.id, computation: () => [] })
  readonly filtered = computed(() => {
    const rows = filterResources(this.rows(), {
      section: this.section(),
      text: this.home.searchText(),
      creatorId: this.mine() ? this.home.me()?.id : null,
      tags: this.tags()
    })
    return this.descending() ? rows : rows.reverse()
  })

  readonly wide = toSignal(
    inject(BreakpointObserver)
      .observe('(min-width: 1180px)')
      .pipe(map((result) => result.matches)),
    { initialValue: false }
  )
  // undefined follows the first available resource on desktop. null means the user closed the inspector.
  readonly selection = linkedSignal<string, string | null | undefined>({
    source: this.id,
    computation: () => undefined
  })
  readonly selected = computed(() => {
    const key = this.selection()
    if (key === null) return null
    const visible = this.filtered()
    const exact = key && visible.find((row) => keyOf(row) === key)
    return exact || (this.wide() ? visible[0] : null)
  })
  readonly detail = toSignal(
    toObservable(this.selected).pipe(
      switchMap((row) =>
        row?.section === 'xperts'
          ? this.home.xpertService
              .getTeam(row.id, {
                relations: [
                  'agent',
                  'agent.copilotModel',
                  'agents',
                  'executors',
                  'copilotModel',
                  'knowledgebases',
                  'toolsets'
                ]
              })
              .pipe(
                map((team) => ({
                  id: row.id,
                  model: team.agent?.copilotModel?.model || team.copilotModel?.model,
                  links: linkedResources(team, this.rows()),
                  failed: false
                })),
                catchError(() => of({ id: row.id, model: null, links: [] as WorkspaceResource[], failed: true })),
                startWith(null)
              )
          : of(null)
      )
    )
  )
  readonly assistant = computed(() =>
    this.selected()?.section === 'xperts' && this.detail()?.id === this.selected()?.id ? this.detail() : null
  )

  toggleTag(name: string) {
    this.tags.update((tags) => (tags.includes(name) ? tags.filter((tag) => tag !== name) : [...tags, name]))
  }
  clear() {
    this.home.searchControl.setValue('')
    this.tags.set([])
    this.mine.set(false)
    this.section.set(null)
  }
  select(row: WorkspaceResource) {
    if (!this.filtered().includes(row)) this.clear()
    this.selection.set(keyOf(row))
  }
  @HostListener('document:keydown.escape')
  dismiss() {
    if (!this.wide() && this.selected()) this.selection.set(null)
  }
  manage(section: ResourceSection, launch?: WorkspaceLaunch) {
    if (!this.id()) return
    void this.home.router.navigate(['/xpert/w', this.id(), section], { info: launch })
  }
  create(section: ResourceSection, action: 'new' | 'import' = 'new') {
    if (this.home.canWriteWorkspace()) this.manage(section, new WorkspaceLaunch(this.id(), section, action))
  }
  open(row: WorkspaceResource) {
    if (!this.rows().includes(row)) return
    const router = this.home.router
    switch (row.section) {
      case 'xperts':
        return router.navigate(['/xpert/x', row.id, 'agents'])
      case 'knowledges':
        return router.navigate(['/xpert/knowledges', row.id], { queryParams: { returnTo: router.url } })
      case 'custom':
        return router.navigate(['/xpert/tool', row.id])
      case 'connectors':
        return router.navigate(['/xpert/w', this.id(), row.section], {
          queryParams: { provider: row.name, organizationId: this.workspace().organizationId }
        })
      default:
        return this.manage(row.section, new WorkspaceLaunch(this.id(), row.section, 'open', row.id))
    }
  }
}
