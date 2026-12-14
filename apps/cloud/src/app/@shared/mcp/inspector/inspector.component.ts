import { McpUpgradeComponent } from './upgrade.component'
import { mcpToolVersion } from '../mcp-tool-version'
import { McpToolPickerComponent } from '../mcp-tool-picker.component'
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
  imports: [
    McpUpgradeComponent,
    McpToolPickerComponent,
    TranslateModule,
    ZardButtonComponent,
    ZardIconComponent,
    ...ZardSelectImports
  ],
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
  readonly editing = linkedSignal(() => {
    this.item()
    return ''
  })
  readonly version = mcpToolVersion(this.#api, () => (this.canWrite() && !this.identityOnly() ? this.item() : null))
  readonly toolVersion = this.version.state
  readonly available = computed(() => {
    if (!this.version.ready()) return []
    const unavailable = new Set(this.toolVersion()?.unavailable)
    return this.row().tools.filter((tool) => !unavailable.has(tool.name))
  })
  readonly initialSelection = computed(() => {
    const id = this.target()
    const current = this.assistants()?.find((a) => a.id === id)
    const tools = this.available().map((t) => t.name)
    const explicit = new Set(this.toolVersion()?.explicit)
    if (this.bound().includes(id)) return tools.filter((name) => this.recent().get(id)?.includes(name))
    if (!current?.linked) return tools.length === 1 && !explicit.has(tools[0]) ? tools : []
    return tools.filter((name) => (current.enabled ? current.enabled.includes(name) : !explicit.has(name)))
  })
  readonly selection = linkedSignal({
    source: () => ({
      item: this.item(),
      target: this.target(),
      initial: this.initialSelection(),
      available: this.available()
    }),
    computation: (next, previous): string[] => {
      // A check or watch notification can replace the version while the picker is open.
      if (
        previous &&
        previous.source.item === next.item &&
        previous.source.target === next.target &&
        previous.value !== previous.source.initial
      ) {
        const names = new Set(next.available.map((tool) => tool.name))
        return previous.value.filter((name) => names.has(name))
      }
      return next.initial
    }
  })
  readonly canSave = computed(() => {
    const selected = this.selection()
    if (!this.version.ready() || !this.target() || !selected.length || this.busy()) return false
    const initial = this.initialSelection()
    return !this.editing() || selected.length !== initial.length || selected.some((name) => !initial.includes(name))
  })
  readonly recent = linkedSignal(() => {
    this.item()
    return new Map<string, string[]>()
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

  readonly #targets = derivedAsync(() => {
    if (this.identityOnly() || !this.canWrite()) return of(undefined)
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
  readonly editingName = computed(() => {
    const item = this.linked().find((a) => a.id === this.editing())
    return item?.title || item?.name
  })
  readonly candidates = computed(
    () => this.assistants()?.filter((x) => !x.linked && !x.locked && !this.bound().includes(x.id)) ?? []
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
      this.version.ready() &&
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
          this.login.set({ id, link: '', host: '' })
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
  editBinding(id: string) {
    if (this.busy() || !this.version.ready() || !this.linked().some((a) => a.id === id && !a.locked)) return
    this.target.set(id)
    this.editing.set(id)
    this.binding.set(true)
  }
  async bind(remove = false) {
    const item = this.item()
    const target = this.target()
    const editing = this.editing() === target
    const candidates = editing ? this.linked() : this.candidates()
    const selected = this.selection()
    if (!target || !this.canWrite() || this.busy() || !candidates.some((x) => x.id === target && !x.locked)) return
    if (
      remove
        ? !editing
        : !this.canSave() || selected.some((name) => !this.available().some((tool) => tool.name === name))
    )
      return
    this.busy.set(true)
    this.error.set('')
    try {
      await firstValueFrom(
        remove
          ? this.#assistants.unbindMcp(target, item.workspaceId, item.id)
          : this.#assistants.bindMcp(target, item.workspaceId, item.id, selected)
      )
      if (this.item() === item) {
        if (editing) this.refresh.emit()
        else {
          this.recent.update((entries) => new Map(entries).set(target, selected))
          this.bound.update((ids) => [...ids, target])
        }
        this.editing.set('')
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
