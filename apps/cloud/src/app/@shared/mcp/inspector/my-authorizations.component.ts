import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent, ZardIconComponent, ZardSelectImports } from '@xpert-ai/headless-ui'
import { IXpertToolset, McpConsumerOAuthClientService, Store, XpertToolsetService } from '@cloud/app/@core'
import { derivedAsync } from 'ngxtension/derived-async'
import { catchError, combineLatest, filter, map, of, startWith, Subject, switchMap, timeout } from 'rxjs'
import { McpInspectorComponent } from './inspector.component'
import { describeService, identities, McpIdentity } from './mcp-service'

@Component({
  selector: 'xp-my-mcp-authorizations',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule, ZardButtonComponent, ZardIconComponent, ...ZardSelectImports, McpInspectorComponent],
  template: `
    <section class="border-t border-border pt-5">
      <button
        z-button
        zType="ghost"
        class="w-full justify-between px-0"
        [attr.aria-expanded]="open()"
        (click)="open.set(!open())"
      >
        {{ 'XP.MCP.MyAuthorizations' | translate }}<z-icon zType="huge-chevron-down" [class.rotate-180]="open()" />
      </button>
      @if (open() && organizationId()) {
        <div class="mt-3 space-y-3 text-sm">
          @if (services() === null) {
            <span role="alert">{{ 'XP.MCP.ListFailed' | translate }}</span>
          } @else if (!services()) {
            <span role="status">{{ 'XP.MCP.Loading' | translate }}</span>
          } @else if (current(); as item) {
            <z-select
              class="block w-full"
              [zValue]="item.id"
              (zSelectionChange)="choose($event)"
              [attr.aria-label]="'XP.MCP.Service' | translate"
            >
              @for (service of services(); track service.id) {
                <z-select-item [zValue]="service.id">{{ service.workspaceName }} · {{ service.name }}</z-select-item>
              }
            </z-select>
            @if (row(); as detail) {
              <xp-mcp-inspector
                [row]="detail"
                [canWrite]="false"
                [canRun]="true"
                [canManage]="false"
                [identityOnly]="true"
                (retryStatus)="retryStatus.next($event)"
                (refresh)="reload()"
              />
            } @else {
              <span role="status" class="text-muted-foreground">{{ 'XP.COMMON.Loading' | translate }}</span>
            }
          } @else {
            <p class="text-muted-foreground">{{ 'XP.MCP.MemberHint' | translate }}</p>
          }
        </div>
      }
    </section>
  `
})
export class MyMcpAuthorizationsComponent {
  readonly #api = inject(XpertToolsetService)
  readonly #oauth = inject(McpConsumerOAuthClientService)
  readonly #store = inject(Store)
  readonly organizationId = toSignal(this.#store.selectOrganizationId())
  readonly #user = toSignal(this.#store.user$.pipe(map((user) => user?.id)))
  readonly open = linkedSignal(() => {
    this.organizationId()
    this.#user()
    return false
  })
  readonly #refresh = signal(0)
  readonly retryStatus = new Subject<string>()
  readonly #selected = linkedSignal(() => {
    this.organizationId()
    this.#user()
    return ''
  })
  readonly services = derivedAsync(() => {
    this.#refresh()
    if (!this.open() || !this.organizationId() || !this.#user()) return of([])
    return this.#api.myMcpAuthorizations().pipe(
      startWith(undefined),
      catchError(() => of(null))
    )
  })
  readonly current = computed(() => this.services()?.find((s) => s.id === this.#selected()) ?? this.services()?.[0])
  readonly row = derivedAsync(() => {
    const item = this.current()
    if (!item) return of(null)
    const entries = identities(item)
    if (!entries.length) return of(describeService(item, []))
    return combineLatest(entries.map((entry) => this.watchStatus(item, entry))).pipe(
      map((servers) => describeService(item, servers))
    )
  })

  private watchStatus(item: IXpertToolset, entry: McpIdentity) {
    return this.retryStatus.pipe(
      filter((key) => key === entry.key),
      startWith(entry.key),
      switchMap(() =>
        this.#oauth.statusMe(item.workspaceId, item.id, entry.key).pipe(
          timeout(15000),
          map(({ status }): McpIdentity => ({ ...entry, status })),
          catchError(() => of<McpIdentity>({ ...entry, status: 'error' })),
          startWith(entry)
        )
      )
    )
  }

  choose(id: unknown) {
    if (typeof id === 'string') this.#selected.set(id)
  }
  reload() {
    this.#refresh.update((n) => n + 1)
  }
}
