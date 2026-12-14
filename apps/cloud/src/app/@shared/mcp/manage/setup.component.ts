import { DialogRef } from '@angular/cdk/dialog'
import { HttpErrorResponse } from '@angular/common/http'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  HostListener,
  input,
  linkedSignal,
  output,
  signal
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import {
  XpDialogFrameImports,
  ZardButtonComponent,
  ZardCheckboxComponent,
  ZardIconComponent,
  ZardInputDirective
} from '@xpert-ai/headless-ui'
import {
  IEnvironment,
  IXpertToolset,
  McpConsumerOAuthClientService,
  MCPServerType,
  McpPreview,
  TMCPServer,
  XpertToolsetCategoryEnum,
  XpertToolsetService
} from '@cloud/app/@core'
import { derivedAsync } from 'ngxtension/derived-async'
import { catchError, firstValueFrom, map, of } from 'rxjs'
import { hasMcpUrlCredentials, mcpSetupServer } from '../mcp-server-config'
import { MCPServerFormComponent } from '../server/server.component'
import type { TXpertMCPManageComponentRet } from './manage.component'

@Component({
  selector: 'xp-mcp-setup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ...XpDialogFrameImports,
    ZardIconComponent,
    ZardButtonComponent,
    ZardInputDirective,
    ZardCheckboxComponent,
    TranslateModule,
    FormsModule,
    MCPServerFormComponent
  ],
  templateUrl: './setup.component.html'
})
export class McpSetupComponent {
  readonly workspaceId = input.required<string>()
  readonly initial = input<Partial<IXpertToolset>>()
  readonly environment = input<IEnvironment>()
  readonly config = input<TMCPServer>()
  readonly advanced = output<Partial<IXpertToolset>>()
  readonly #dialog = inject(DialogRef<TXpertMCPManageComponentRet>)
  readonly #api = inject(XpertToolsetService)
  readonly #oauth = inject(McpConsumerOAuthClientService)
  readonly canManage = input(false)
  readonly #destroy = inject(DestroyRef)
  readonly existing = derivedAsync(() =>
    this.#api.getAllByWorkspace(this.workspaceId(), { where: { category: XpertToolsetCategoryEnum.MCP } }).pipe(
      map(({ items }) => items),
      catchError(() => of([]))
    )
  )
  readonly step = signal(1)
  readonly server = linkedSignal<TMCPServer>(() => ({ ...this.config(), type: MCPServerType.HTTP }))
  readonly urlHasCredentials = computed(() => hasMcpUrlCredentials(this.server().url))
  readonly name = linkedSignal(() => this.initial()?.name ?? '')
  readonly host = computed(() => {
    try {
      const u = new URL(this.server().url)
      return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && !u.hash ? u.host : ''
    } catch {
      return ''
    }
  })
  readonly displayName = computed(() => this.name().trim() || this.host())
  readonly duplicate = computed(() => this.existing()?.some((item) => item.name === this.displayName()))
  readonly existingUrl = computed(
    () =>
      !!this.host() &&
      this.existing()?.some((item) => {
        try {
          const parsed = JSON.parse(item.schema)
          return Object.values<TMCPServer>(parsed.mcpServers ?? parsed.servers).some((s) => s.url === this.server().url)
        } catch {
          return false
        }
      })
  )
  readonly preview = signal<McpPreview>(null)
  readonly enabled = signal<string[]>([])
  readonly available = computed(
    () => this.preview()?.server.tools.filter((tool) => tool.visibility?.includes('model') ?? true) ?? []
  )
  readonly sections = computed(() => {
    const s = this.preview()?.server
    if (!s) return []
    return [
      { key: 'Resources', names: s.resources.map((i) => i.name) },
      { key: 'ResourceTemplates', names: s.resourceTemplates.map((i) => i.name) },
      { key: 'Prompts', names: s.prompts.map((i) => i.name) },
      { key: 'Apps', names: s.apps.map((i) => i.title || i.toolName) }
    ].filter((group) => group.names.length)
  })
  readonly partial = computed(() => Object.keys(this.preview()?.server.errors ?? {}).length > 0)
  readonly busy = signal(false)
  readonly error = signal('')
  readonly link = signal('')
  readonly loginHost = computed(() => (this.link() ? new URL(this.link()).host : ''))
  readonly valid = computed(() => {
    const auth = this.server().auth
    if (this.urlHasCredentials()) return false
    if (this.step() === 3) return !!(this.enabled().length || this.sections().length)
    if (!this.host() || this.duplicate()) return false
    if (this.step() === 1) return true
    if (auth?.type === 'oauth') return auth.binding === 'user' || this.canManage()
    if (Object.entries(this.server().headers ?? {}).some(([key, value]) => !key.trim() || !value.trim())) return false
    return auth?.type !== 'api_key' || !!(auth.headerName.trim() && auth.value.trim())
  })
  readonly userBinding = computed(() => {
    const auth = this.server().auth
    return auth?.type === 'oauth' && auth.binding === 'user'
  })
  readonly action = computed(() =>
    this.step() === 3
      ? 'SaveService'
      : this.step() === 2 && this.server().auth?.type === 'oauth'
        ? 'AuthorizePreview'
        : 'Detect'
  )
  #draftId: string
  #poll: ReturnType<typeof setTimeout>
  constructor() {
    this.#destroy.onDestroy(() => this.discard())
  }

  setUrl(url: string) {
    this.server.update((s) => ({ ...s, url: url.trim() }))
    this.error.set('')
  }
  private toolset(server: TMCPServer): Partial<IXpertToolset> {
    return {
      ...this.initial(),
      name: this.displayName(),
      workspaceId: this.workspaceId(),
      category: XpertToolsetCategoryEnum.MCP,
      type: MCPServerType.HTTP,
      schema: JSON.stringify({ mcpServers: { '': server } })
    }
  }
  useAdvanced() {
    if (this.busy() || this.urlHasCredentials()) return
    this.discard()
    this.advanced.emit(this.toolset(this.server()))
  }
  toggle(name: string, checked: boolean) {
    this.enabled.update((items) => (checked ? [...items, name] : items.filter((i) => i !== name)))
  }
  discard() {
    clearTimeout(this.#poll)
    const draft = this.#draftId
    this.#draftId = null
    this.link.set('')
    if (draft)
      this.#oauth.discard(this.workspaceId(), draft).subscribe({
        error: () => {
          /* Server expiry also invalidates abandoned drafts. */
        }
      })
  }
  back() {
    const pending = !!this.link()
    this.discard()
    this.error.set('')
    this.preview.set(null)
    this.step.set(pending ? 2 : this.step() - 1)
  }
  @HostListener('keydown.escape')
  close() {
    if (!this.busy()) this.#dialog.close({ saved: false })
  }
  async next() {
    if (!this.valid() || this.busy() || this.link()) return
    const server = this.server()
    const auth = server.auth
    this.error.set('')
    if (this.step() === 1 && ((auth && auth.type !== 'none') || Object.keys(server.headers ?? {}).length)) {
      this.step.set(2)
      return
    }
    this.busy.set(true)
    try {
      if (this.step() === 3) {
        await this.save()
      } else {
        if (auth?.type === 'oauth') {
          this.discard()
          const state = await firstValueFrom(
            this.#oauth.beginDraft(this.workspaceId(), { url: server.url, binding: auth.binding, scopes: auth.scopes })
          )
          this.#draftId = state.toolsetId
          if (this.#destroy.destroyed) {
            this.discard()
            return
          }
          if (state.status !== 'connected') {
            if (!state.authorizationUrl) throw new Error()
            this.link.set(state.authorizationUrl)
            this.poll(state.toolsetId, Date.now() + 600000)
            return
          }
        }
        await this.detect()
      }
    } catch (e) {
      this.fail(e)
    } finally {
      this.busy.set(false)
    }
  }
  private poll(id: string, deadline: number) {
    this.#poll = setTimeout(async () => {
      try {
        const state = await firstValueFrom(this.#oauth.draftState(this.workspaceId(), id))
        if (this.#draftId !== id) return
        if (state.status === 'pending' && Date.now() < deadline) {
          this.poll(id, deadline)
          return
        }
        if (state.status !== 'connected') throw new Error()
        this.link.set('')
        this.busy.set(true)
        await this.detect()
      } catch (e) {
        if (this.#draftId === id) this.fail(e)
      } finally {
        if (this.#draftId === id) this.busy.set(false)
      }
    }, 1500)
  }
  private fail(e: unknown) {
    this.busy.set(false)
    if (this.step() === 3) {
      this.error.set('SaveFailed')
      return
    }
    this.discard()
    if (e instanceof HttpErrorResponse && e.status === 422) {
      if (this.step() === 1) this.server.update((s) => ({ ...s, auth: { type: 'oauth', binding: 'user' } }))
      else this.error.set('NeedsLogin')
      this.step.set(2)
    } else
      this.error.set(
        e instanceof HttpErrorResponse && e.status === 403
          ? 'AccessDenied'
          : this.step() === 2 && this.server().auth?.type === 'oauth'
            ? 'LoginFailed'
            : 'DetectFailed'
      )
  }
  private async detect() {
    const result = await firstValueFrom(
      this.#api.previewMcp(this.workspaceId(), {
        name: this.displayName(),
        server: mcpSetupServer(this.server()),
        draftId: this.#draftId ?? undefined
      })
    )
    this.preview.set(result)
    this.enabled.set([])
    this.step.set(3)
  }
  private async save() {
    const preview = this.preview()
    const server = mcpSetupServer(this.server())
    const toolset = this.toolset(server)
    const enabled = this.enabled()
    const saved = this.#draftId
      ? await firstValueFrom(
          this.#api.commitMcp(this.workspaceId(), {
            server,
            name: toolset.name,
            description: toolset.description,
            avatar: toolset.avatar?.url ? { url: toolset.avatar.url } : undefined,
            draftId: this.#draftId,
            enabled
          })
        )
      : await firstValueFrom(
          this.#api.create({
            ...toolset,
            options: { ...toolset.options, disableToolDefault: true },
            tools: preview.tools.map((t) => ({ ...t, disabled: !enabled.includes(t.name) }))
          })
        )
    this.#draftId = null
    this.#dialog.close({ saved: true, toolset: { ...toolset, id: saved.id } })
  }
}
