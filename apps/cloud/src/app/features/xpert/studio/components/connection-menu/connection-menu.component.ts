import { mcpToolVersion } from '@cloud/app/@shared/mcp/mcp-tool-version'
import { XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { CdkListboxModule, type ListboxValueChangeEvent } from '@angular/cdk/listbox'
import { CdkMenuModule } from '@angular/cdk/menu'

import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { FConnectionComponent } from '@foblex/flow'
import { TranslateModule } from '@ngx-translate/core'
import {
  getEnabledTools,
  IXpertAgent,
  IXpertToolset,
  TXpertTeamConnection,
  TXpertTeamNode
} from '@cloud/app/@core/types'
import { derivedAsync } from 'ngxtension/derived-async'
import { catchError, of, startWith } from 'rxjs'
import { XpertStudioApiService } from '../../domain'

@Component({
  standalone: true,
  imports: [ZardIconComponent, TranslateModule, FormsModule, CdkMenuModule, CdkListboxModule],
  selector: 'xpert-studio-connection-menu',
  templateUrl: './connection-menu.component.html',
  styleUrls: ['./connection-menu.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    tabindex: '-1'
  }
})
export class XpertStudioConnectionMenuComponent {
  readonly studioService = inject(XpertStudioApiService)

  // Inputs
  readonly connection = input<TXpertTeamConnection>()
  readonly connectionComponent = input<FConnectionComponent>()

  // States
  readonly agentKey = computed(() => (this.connection().type === 'toolset' ? this.connection().from : null))
  readonly toolsetId = computed(() => (this.connection().type === 'toolset' ? this.connection().to : null))
  readonly isSubAgentConnection = computed(() => ['agent', 'xpert'].includes(this.connection()?.type))
  readonly requiredSubAgent = computed(() => !!this.connection()?.required)

  readonly agentNode = computed(
    () =>
      this.studioService
        .viewModel()
        .nodes?.find((_) => _.type === 'agent' && _.key === this.agentKey()) as TXpertTeamNode & {
        type: 'agent'
        entity: IXpertAgent
      }
  )
  readonly toolsetNode = computed(
    () =>
      this.studioService
        .viewModel()
        .nodes?.find((_) => _.type === 'toolset' && _.key === this.toolsetId()) as TXpertTeamNode & {
        type: 'toolset'
        entity: IXpertToolset
      }
  )
  readonly positions = computed(() => this.toolsetNode()?.entity?.options?.toolPositions)
  // Toolset
  // Retrieve the latest information about the toolset
  readonly toolsetDetail = derivedAsync(() => {
    return this.toolsetId()
      ? this.studioService.getToolset(this.toolsetId()).toolset$.pipe(
          startWith(null),
          catchError(() => of(null))
        )
      : of(null)
  })

  readonly isMcp = computed(() => this.toolsetDetail()?.category === XpertToolsetCategoryEnum.MCP)
  readonly toolsetName = computed(
    () => (this.isMcp() && this.toolsetNode()?.entity?.name) || this.toolsetDetail()?.name
  )

  readonly version = mcpToolVersion(this.studioService.toolsetService, this.toolsetDetail)
  readonly tools = computed(() => {
    if (!this.version.ready()) return []
    const unavailable = new Set(this.version.state()?.unavailable)
    return getEnabledTools(this.toolsetDetail())?.filter((t) => !unavailable.has(t.name)) ?? []
  })
  readonly #allTools = computed(() => this.tools().map((t) => t.name))
  readonly agent = computed(() => this.agentNode()?.entity)
  readonly #bound = computed(() => {
    const name = this.toolsetName()
    const selected = this.agent()?.options?.availableTools?.[name]
    if (!this.isMcp()) return selected?.length ? selected : this.#allTools()
    const primary = this.studioService.viewModel()?.team?.agent
    const saved = selected ?? (primary?.key === this.agentKey() ? primary.options?.availableTools?.[name] : undefined)
    if (saved?.length) return saved
    const explicit = new Set(this.version.state()?.explicit)
    return (
      getEnabledTools(this.toolsetDetail())
        ?.map((tool) => tool.name)
        .filter((name) => !explicit.has(name)) ?? []
    )
  })
  readonly availableTools = computed(() => this.#bound().filter((name) => this.#allTools().includes(name)))

  readonly selectedAll = computed(
    () => this.#allTools().length > 0 && this.#allTools().every((name) => this.availableTools().includes(name))
  )

  updateAvailableTools({ value: tools, listbox }: ListboxValueChangeEvent<string>) {
    // A keyboard range action can clear multiple tools at once. Empty means all in legacy drafts.
    if (
      this.connection().readonly ||
      !this.toolsetDetail() ||
      !this.version.ready() ||
      (this.isMcp() && (!tools.length || tools.some((name) => !this.#allTools().includes(name))))
    ) {
      listbox.value = this.availableTools()
      return
    }

    const options = this.agent().options ?? {}
    const retained = this.isMcp() ? this.#bound().filter((name) => !this.#allTools().includes(name)) : []
    this.studioService.updateXpertAgent(this.agentKey(), {
      options: {
        ...options,
        availableTools: {
          ...(options.availableTools ?? {}),
          [this.toolsetName()]:
            !this.isMcp() && this.#allTools().every((_) => tools.some((name) => name === _))
              ? []
              : [...tools, ...retained]
        }
      }
    })
  }

  updateSubAgentRequired(required: boolean) {
    const connection = this.connection()
    if (!connection || connection.readonly) return

    this.studioService.updateConnection(connection.key, (item) => ({
      ...item,
      required
    }))
  }

  removeConnection() {
    const connection: FConnectionComponent = this.connectionComponent()
    this.studioService.removeConnection(connection.fOutputId(), connection.fInputId())
  }
}
