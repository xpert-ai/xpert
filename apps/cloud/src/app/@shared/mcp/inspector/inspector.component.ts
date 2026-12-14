import { Dialog } from '@angular/cdk/dialog'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  linkedSignal,
  output,
  signal
} from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent, ZardIconComponent, ZardSelectImports } from '@xpert-ai/headless-ui'
import {
  IMcpConsumerServerCapabilities,
  IXpertTool,
  McpConsumerOAuthClientService,
  XpertAPIService,
  XpertToolsetService
} from '@cloud/app/@core'
import { MCPToolTestDialogComponent } from '@cloud/app/@shared/mcp/tool-test'
import { derivedAsync } from 'ngxtension/derived-async'
import { catchError, firstValueFrom, map, of } from 'rxjs'
import { McpIdentity, McpServiceRow, signInLabel } from './mcp-service'

@Component({
  selector: 'xp-mcp-inspector',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule, ZardButtonComponent, ZardIconComponent, ...ZardSelectImports],
  templateUrl: './inspector.component.html'
})
export class McpInspectorComponent {
  readonly signInLabel = signInLabel
  readonly row = input.required<McpServiceRow>()
  readonly canWrite = input.required<boolean>()
  readonly canRun = input.required<boolean>()
  readonly canManage = input.required<boolean>()
  readonly mobile = input(false)
  readonly identityOnly = input(false)
  readonly edit = output<void>()
  readonly closePanel = output<void>()
  readonly refresh = output<void>()
  readonly retryStatus = output<string>()
  readonly #api = inject(XpertToolsetService)
  readonly #oauth = inject(McpConsumerOAuthClientService)
  readonly #assistants = inject(XpertAPIService)
  readonly #destroy = inject(DestroyRef)
  readonly #dialog = inject(Dialog)
  readonly item = computed(() => this.row().item)
  readonly busy = signal(false)
  readonly login = linkedSignal(() => ({ id: this.item().id, link: '', host: '' }))
  readonly confirmDisconnect = linkedSignal(() => ({ id: this.item().id, key: null as string | null }))
  readonly error = linkedSignal(() => {
    this.item()
    return ''
  })
  readonly binding = linkedSignal(() => {
    this.item()
    return false
  })
  readonly target = linkedSignal(() => {
    this.item()
    return ''
  })
  readonly bound = linkedSignal<string[]>(() => {
    this.item()
    return []
  })
  readonly preview = linkedSignal<IMcpConsumerServerCapabilities[]>(() => {
    this.item()
    return null
  })
  readonly workspaceId = computed(() => this.item().workspaceId)
  readonly #hasTools = computed(() => this.row().tools.length > 0)
  readonly #targets = derivedAsync(() => {
    if (!this.canWrite() || !this.#hasTools()) return of(undefined)
    const item = this.item()
    return this.#assistants.listMcpBindingTargets(item.workspaceId, item.id).pipe(
      map((items) => ({ item, items })),
      catchError(() => of({ item, items: null }))
    )
  })
  readonly assistants = computed(() => {
    const result = this.#targets()
    return this.canWrite() && result?.item === this.item() ? result.items : undefined
  })
  readonly linked = computed(() => this.assistants()?.filter((x) => x.linked || this.bound().includes(x.id)) ?? [])
  readonly candidates = computed(
    () => this.assistants()?.filter((x) => !x.linked && !this.bound().includes(x.id)) ?? []
  )
  readonly known = computed(() => {
    const server = this.row().servers[0]?.server
    return new Map(
      this.preview()?.flatMap((group) =>
        group.tools.map((t) => [(server?.toolNamePrefix ? server.toolNamePrefix + '__' : '') + t.name, t] as const)
      )
    )
  })
  readonly trialAllowed = computed(
    () =>
      this.canWrite() &&
      this.canRun() &&
      this.row().servers.length === 1 &&
      this.row().servers[0].server.type === 'http'
  )
  readOnly(tool: IXpertTool) {
    const annotations = this.known().get(tool.name)?.annotations
    return annotations?.readOnlyHint === true && annotations.destructiveHint !== true
  }
  canAuthorize(entry: McpIdentity) {
    const auth = entry.server.auth
    return auth?.type === 'oauth' && (auth.binding === 'user' ? this.canRun() : this.canManage())
  }
  async authorize(entry: McpIdentity, disconnect = false) {
    if (!this.canAuthorize(entry) || this.busy()) return
    const item = this.item()
    const args = [item.workspaceId, item.id, entry.key] as const
    const personal = entry.identity === 'UserIdentity'
    this.error.set('')
    this.busy.set(true)
    try {
      const request = disconnect
        ? personal
          ? this.#oauth.disconnectMe(...args)
          : this.#oauth.disconnect(...args)
        : personal
          ? this.#oauth.authorizeMe(...args)
          : this.#oauth.authorize(...args)
      const result = await firstValueFrom(request)
      if (this.#destroy.destroyed || this.item() !== item) return
      if (result.authorizationUrl) {
        const link = result.authorizationUrl
        this.login.set({ id: item.id, link, host: new URL(link).host })
        this.waitForLogin(item.id, entry.key, personal, Date.now() + 600000)
      } else this.refresh.emit()
    } catch {
      if (this.item() === item) this.error.set('LoginFailed')
    } finally {
      this.busy.set(false)
      this.confirmDisconnect.set({ id: item.id, key: null })
    }
  }
  private waitForLogin(id: string, key: string, personal: boolean, until: number) {
    const state = this.login()
    const active = () => !this.#destroy.destroyed && this.login() === state
    const poll = async () => {
      if (!active()) return
      try {
        const result = await firstValueFrom(
          personal ? this.#oauth.statusMe(this.workspaceId(), id, key) : this.#oauth.status(this.workspaceId(), id, key)
        )
        if (!active()) return
        if (result.status === 'connected') {
          this.refresh.emit()
          return
        }
        if (Date.now() > until) throw new Error()
        setTimeout(poll, 2000)
      } catch {
        if (active()) {
          this.login.set({ id, link: '', host: '' })
          this.error.set('LoginFailed')
        }
      }
    }
    setTimeout(poll, 2000)
  }
  async discover() {
    if (this.busy() || !this.trialAllowed()) return
    this.busy.set(true)
    this.error.set('')
    this.preview.set(null)
    const item = this.item()
    try {
      const result = await firstValueFrom(this.#api.discoverMcpCapabilities(item.workspaceId, item.id))
      if (this.item() === item) this.preview.set(result)
    } catch {
      if (this.item() === item) this.error.set('DetectFailed')
    } finally {
      this.busy.set(false)
    }
  }
  test(tool: IXpertTool) {
    if (!this.trialAllowed() || !this.readOnly(tool)) return
    this.#dialog.open(MCPToolTestDialogComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)',
      data: { tool: { ...tool, toolset: this.item(), toolsetId: this.item().id } }
    })
  }
  selectTarget(value: unknown) {
    if (typeof value === 'string') this.target.set(value)
  }
  async bind() {
    const item = this.item()
    const target = this.target()
    if (!target || !this.canWrite() || this.busy() || !this.candidates().some((x) => x.id === target)) return
    this.busy.set(true)
    this.error.set('')
    try {
      await firstValueFrom(
        this.#assistants.bindMcp(
          target,
          item.workspaceId,
          item.id,
          this.row().tools.map((t) => t.name)
        )
      )
      if (this.item() === item) {
        this.bound.update((ids) => [...ids, target])
        this.binding.set(false)
        this.target.set('')
      }
    } catch {
      if (this.item() === item) this.error.set('BindFailed')
    } finally {
      this.busy.set(false)
    }
  }
}
