import type { TXpertTeamDraft } from '@xpert-ai/contracts'
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, linkedSignal, signal } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent, ZardIconComponent } from '@xpert-ai/headless-ui'
import { type McpServiceSummary, XpertToolsetService } from '@cloud/app/@core/services/xpert-toolset.service'
import { McpConsumerOAuthClientService } from '@cloud/app/@core/services/mcp-consumer-oauth.service'
import { XpertAPIService } from '@cloud/app/@core/services/xpert.service'
import { XpertSettingsEditor } from '../xpert/assistant-settings/xpert-settings.editor'
import { isEqual } from 'lodash-es'
import { derivedAsync } from 'ngxtension/derived-async'
import { catchError, combineLatest, firstValueFrom, map, of, startWith, timeout } from 'rxjs'
import { McpInspectorComponent } from './inspector/inspector.component'
import { describeService, identities, McpIdentity } from './inspector/mcp-service'
import { McpToolPickerComponent } from './mcp-tool-picker.component'

@Component({
  selector: 'xp-assistant-mcp',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule, ZardButtonComponent, ZardIconComponent, McpInspectorComponent, McpToolPickerComponent],
  templateUrl: './assistant-mcp.component.html'
})
export class AssistantMcpComponent {
  readonly editor = inject(XpertSettingsEditor)
  private readonly api = inject(XpertAPIService)
  private readonly toolsets = inject(XpertToolsetService)
  private readonly oauth = inject(McpConsumerOAuthClientService)
  private readonly destroy = inject(DestroyRef)
  readonly workspaceId = computed(() => this.editor.source.draft().team.workspaceId)
  readonly reload = signal(0)
  readonly services = derivedAsync(() => {
    this.reload()
    const id = this.workspaceId()
    if (!id) return of([])
    return this.toolsets.listMcpServices(id).pipe(
      startWith(undefined),
      catchError(() => of(null))
    )
  })
  readonly active = linkedSignal(() => {
    this.workspaceId()
    return ''
  })
  readonly item = computed(() => this.services()?.find((s) => s.id === this.active()))
  readonly refresh = signal(0)
  readonly identity = derivedAsync(() => {
    this.refresh()
    const item = this.item()
    if (!item) return of(null)
    const entries = identities(item)
    if (!entries.length) return of(null)
    return combineLatest(
      entries.map((entry) =>
        entry.identity !== 'UserIdentity'
          ? of(entry)
          : this.oauth.statusMe(item.workspaceId, item.id, entry.key).pipe(
              timeout(15000),
              map(({ status }): McpIdentity => ({ ...entry, status })),
              catchError(() => of<McpIdentity>({ ...entry, status: 'error' })),
              startWith(entry)
            )
      )
    ).pipe(map((servers) => describeService(item, servers)))
  })
  readonly saving = signal(false)
  readonly error = signal(false)
  readonly disabled = computed(
    () => this.saving() || this.editor.composing() || this.editor.publishing() || this.editor.savingDraft()
  )
  // Other settings update the same draft. Reset pending choices only when this binding changes.
  private readonly activeBinding = computed(
    () => {
      const item = this.item()
      return item ? { id: item.id, agentKey: this.editor.source.draft().team.agent?.key, ...this.binding(item) } : null
    },
    { equal: isEqual }
  )
  readonly selection = linkedSignal(() => this.activeBinding()?.selected ?? [])

  binding(item: McpServiceSummary) {
    const { team, nodes, connections } = this.editor.source.draft()
    const agent = nodes.find((n) => n.type === 'agent' && n.key === team.agent?.key)
    const node = nodes.find((n) => n.type === 'toolset' && n.key === item.id)
    const edges = connections.filter((c) => c.type === 'toolset' && c.to === item.id && c.from === agent?.key)
    const linked = edges.length > 0
    const managed = team.options?.assistantCapabilities
    const locked = !!(
      agent?.readonly ||
      node?.readonly ||
      edges.some((edge) => edge.readonly || managed?.connections.some((e) => e.key === edge.key)) ||
      managed?.nodes.some((n) => n.key === item.id)
    )
    const options = agent?.type === 'agent' ? agent.entity.options : undefined
    const name = node?.type === 'toolset' ? node.entity.name || item.name : item.name
    const legacy = options?.availableTools?.[name] ?? team.agent?.options?.availableTools?.[name]
    const tools = item.tools?.map((t) => t.name) ?? []
    const allowed = legacy?.length ? legacy : tools.filter((name) => !item.explicitTools?.includes(name))
    return { linked, locked, selected: linked ? tools.filter((t) => allowed.includes(t)) : [] }
  }

  toggle(id: string) {
    this.error.set(false)
    this.active.set(this.active() === id ? '' : id)
  }

  async apply(remove = false) {
    const item = this.item()
    if (!item || this.disabled() || this.binding(item).locked || (!remove && !this.selection().length)) return
    const enabled = remove ? null : this.selection()
    this.saving.set(true)
    this.editor.composing.set(true)
    this.error.set(false)
    try {
      if (!(await this.editor.save())) throw new Error()
      const snapshot = this.editor.source.draft()
      const result = await firstValueFrom(
        this.api.composeMcp(this.editor.source.id, item.workspaceId, item.id, enabled)
      )
      if (this.destroy.destroyed) return
      if (this.item() !== item || this.editor.source.draft() !== snapshot) throw new Error()
      this.editor.source.update((draft) => {
        const { agentKey: key, node, edge } = result
        const primary = draft.nodes.find((n) => n.type === 'agent' && n.key === key)
        if (primary?.type !== 'agent' || key !== draft.team.agent?.key || (!remove && (!node || !edge)))
          throw new Error()
        // Keep the current editor's settings, positions and unrelated connections.
        const availableTools = {
          ...draft.team.agent.options?.availableTools,
          ...primary.entity.options?.availableTools
        }
        if (remove) delete availableTools[result.key]
        else if (result.enabled?.length) availableTools[result.key] = result.enabled
        else throw new Error()
        const options = { ...draft.team.agent.options, availableTools }
        const team = { ...draft.team, agent: { ...draft.team.agent, options } }
        const matches = (e: TXpertTeamDraft['connections'][number]) =>
          e.type === 'toolset' && e.from === key && e.to === item.id
        const connections = remove ? draft.connections.filter((e) => !matches(e)) : [...draft.connections]
        if (!remove && edge && !connections.some(matches)) connections.push(edge)
        const nodes = draft.nodes
          .filter((n) => node || n.key !== item.id)
          .map((n) =>
            n.type === 'agent' && n.key === key
              ? {
                  ...n,
                  entity: { ...n.entity, options: { ...n.entity.options, availableTools: options.availableTools } }
                }
              : n
          )
        if (node && !nodes.some((n) => n.key === item.id)) nodes.push(node)
        return { ...draft, team, nodes, connections }
      })
      if (!(await this.editor.save())) throw new Error()
      this.active.set('')
    } catch {
      this.error.set(true)
    } finally {
      this.saving.set(false)
      this.editor.composing.set(false)
    }
  }
}
