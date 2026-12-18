import { A11yModule } from '@angular/cdk/a11y'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injectable,
  linkedSignal,
  output,
  signal
} from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import { TranslateModule } from '@ngx-translate/core'
import type { IXpertWorkspace } from '@xpert-ai/contracts'
import {
  ZardIconComponent,
  ZardPopoverComponent,
  ZardPopoverDirective,
  ZardSearchInputComponent
} from '@xpert-ai/headless-ui'
import { catchError, map, of, startWith, Subject, switchMap } from 'rxjs'
import { AIPermissionsEnum, RequestScopeLevel, ScopeService, Store, XpertWorkspaceService } from '../../@core'

type WorkspaceList = { items: IXpertWorkspace[]; status: 'idle' | 'loading' | 'ready' | 'error' }
const idle: WorkspaceList = { items: [], status: 'idle' }

/** The assistant directory has its own runtime filter, independent of the authoring workspace. */
@Injectable()
export class SidebarAssistantWorkspaces {
  private readonly store = inject(Store)
  private readonly scope = inject(ScopeService).activeScope
  private readonly api = inject(XpertWorkspaceService)
  private readonly user = toSignal(this.store.user$)
  private readonly permissions = toSignal(this.store.userRolePermissions$)
  private readonly reload = new Subject<void>()
  readonly context = computed(
    () => {
      this.permissions()
      const scope = this.scope()
      const user = this.user()
      if (
        scope.level !== RequestScopeLevel.ORGANIZATION ||
        !scope.organizationId ||
        !user?.id ||
        !this.store.hasPermission(AIPermissionsEnum.XPERT_VIEW)
      ) {
        return null
      }
      return { organizationId: scope.organizationId, userId: user.id, tenantId: user.tenantId }
    },
    {
      equal: (a, b) => a?.organizationId === b?.organizationId && a?.userId === b?.userId && a?.tenantId === b?.tenantId
    }
  )

  readonly list = toSignal(
    toObservable(this.context).pipe(
      switchMap((context) => {
        if (!context) return of(idle)
        return this.reload.pipe(
          switchMap(() => this.loadForOrganization(context.organizationId)),
          startWith(idle)
        )
      })
    ),
    { initialValue: idle }
  )
  readonly selected = linkedSignal<WorkspaceList, IXpertWorkspace | null>({
    source: this.list,
    computation: ({ status, items }, previous) => {
      if (status === 'idle' || !previous?.value) return null
      if (status !== 'ready') return previous.value
      return items.find((item) => item.id === previous.value.id) ?? null
    }
  })

  load() {
    this.reload.next()
  }

  private loadForOrganization(organizationId: string) {
    return this.api.getAllMy(undefined, { purpose: 'runtime' }).pipe(
      map(
        ({ items }): WorkspaceList => ({
          status: 'ready',
          items: items.filter(
            (item) =>
              item.organizationId === organizationId &&
              item.status !== 'archived' &&
              (item.capabilities?.canRead || item.capabilities?.canRun)
          )
        })
      ),
      catchError(() => of<WorkspaceList>({ status: 'error', items: [] })),
      startWith<WorkspaceList>({ status: 'loading', items: [] })
    )
  }
}

@Component({
  selector: 'xp-sidebar-assistant-workspace',
  imports: [
    A11yModule,
    TranslateModule,
    ZardIconComponent,
    ZardPopoverComponent,
    ZardPopoverDirective,
    ZardSearchInputComponent
  ],
  templateUrl: './cloud-sidebar-assistant-workspace.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0 flex-1' }
})
export class CloudSidebarAssistantWorkspaceComponent {
  readonly workspaces = inject(SidebarAssistantWorkspaces)
  readonly open = linkedSignal(() => {
    this.workspaces.context()
    return false
  })
  readonly openChange = output<boolean>()
  readonly query = signal('')
  readonly matches = computed(() => {
    const keyword = this.query().trim().toLocaleLowerCase()
    return this.workspaces.list().items.filter((item) => item.name.toLocaleLowerCase().includes(keyword))
  })

  visibilityChanged(open: boolean) {
    this.open.set(open)
    this.openChange.emit(open)
    this.query.set('')
    if (open) this.workspaces.load()
  }

  select(workspace: IXpertWorkspace | null) {
    this.workspaces.selected.set(workspace)
    this.open.set(false)
  }

  navigate(event: KeyboardEvent, panel: HTMLElement) {
    if (event.isComposing || !(event.target instanceof HTMLElement)) return
    const fromSearch = event.target instanceof HTMLInputElement
    if (event.key === 'Enter' && fromSearch && this.query().trim()) {
      event.preventDefault()
      const match = this.matches()[0]
      if (match) this.select(match)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const options = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-workspace-option]'))
    const index = options.findIndex((button) => button === event.target)
    let next = index + (event.key === 'ArrowDown' ? 1 : -1)
    if (fromSearch && event.key === 'ArrowUp') next = options.length - 1
    if (fromSearch && event.key === 'ArrowDown' && this.query().trim() && this.matches().length) next = 1
    const target = options[next] ?? panel.querySelector('input')
    target?.focus()
  }
}
