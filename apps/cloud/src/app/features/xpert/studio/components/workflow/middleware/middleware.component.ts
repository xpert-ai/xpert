import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { ZardIconComponent, myRxResource, XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { FFlowModule } from '@foblex/flow'
import { XpSpinComponent } from '@xpert-ai/headless-ui'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { isEqual } from 'lodash-es'
import { NgxJsonViewerModule } from 'ngx-json-viewer'
import { NgxFloatUiModule, NgxFloatUiTriggers } from 'ngx-float-ui'
import {
  injectXpertAgentAPI,
  IWFNMiddleware,
  TAgentMiddlewareTool,
  XpertAgentExecutionStatusEnum
} from 'apps/cloud/src/app/@core'
import { WorkflowBaseNodeComponent } from '../workflow-base.component'
import { XpertExecutionService } from '../../../services/execution.service'
import { map } from 'rxjs/operators'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'
@Component({
  selector: 'xpert-workflow-node-middleware',
  templateUrl: './middleware.component.html',
  styleUrls: ['./middleware.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    FFlowModule,
    ...ZardTooltipImports,
    TranslateModule,
    NgxFloatUiModule,
    NgxJsonViewerModule,
    XpI18nPipe,
    XpSpinComponent,
    IconComponent
  ]
})
export class XpertWorkflowNodeMiddlewareComponent extends WorkflowBaseNodeComponent {
  eXpertAgentExecutionEnum = XpertAgentExecutionStatusEnum
  eNgxFloatUiTriggers = NgxFloatUiTriggers

  readonly agentAPI = injectXpertAgentAPI()
  readonly executionService = inject(XpertExecutionService)

  readonly key = computed(() => this.node()?.key)
  readonly middlewareEntity = computed(() => this.entity() as IWFNMiddleware)
  readonly description = computed(() => this.middlewareEntity()?.description)
  readonly provider = computed(() => this.middlewareEntity()?.provider)
  readonly required = computed(() => this.middlewareEntity()?.required === true)

  readonly parentAgents = computed(
    () => {
      const parentKeys = this.connections()
        .filter((conn) => conn.to === this.key())
        .map((conn) => conn.from)
      return this.nodes()
        .filter((node) => parentKeys.includes(node.key) && node.type === 'agent')
        .map((node) => node.key)
    },
    { equal: isEqual }
  )

  readonly canBeConnectedInputs = computed(() =>
    this.nodes()
      .filter((_) => _.type === 'agent' && !this.parentAgents().includes(_.key))
      .map((_) => _.key)
  )

  readonly agentMiddlewares = toSignal(this.agentAPI.agentMiddlewareCatalog$)

  readonly providerMeta = computed(() => this.agentMiddlewares()?.find((m) => m.meta?.name === this.provider())?.meta)
  readonly #providerName = computed(() => this.providerMeta()?.name)
  readonly #options = computed(() => this.middlewareEntity()?.options, { equal: isEqual })
  readonly #xpertId = computed(() => this.studioService.viewModel()?.team?.id)
  readonly #toolsRes = myRxResource({
    options: { debounceTime: 500 },
    request: () => ({
      provider: this.#providerName(),
      options: this.#options(),
      xpertId: this.#xpertId()
    }),
    loader: ({ request }) => {
      return request.provider
        ? this.agentAPI
            .getAgentMiddleware(request.provider, request.options, request.xpertId)
            .pipe(map((res) => res.tools))
        : null
    }
  })
  readonly loading = computed(() => this.#toolsRes.status() === 'loading')
  readonly error = this.#toolsRes.error

  readonly toolMessages = computed(() => this.executionService.toolMessages(), { equal: isEqual })
  readonly tools = computed(() => {
    const tools = this.#toolsRes.value() ?? []
    const provider = this.provider()
    const executions =
      this.toolMessages()
        ?.map((_) => _.data)
        .filter((e) => e.toolset === provider) ?? []
    const toolMap = new Map<string, TAgentMiddlewareTool & { executions: any[] }>()

    tools.forEach((tool) => {
      toolMap.set(tool.name, {
        ...tool,
        executions: []
      })
    })

    executions.forEach((execution) => {
      const name = execution.tool || 'compression'
      if (!toolMap.has(name)) {
        toolMap.set(name, {
          name,
          executions: []
        })
      }
      const toolEntry = toolMap.get(name)
      if (toolEntry) {
        toolEntry.executions.push(execution)
      }
    })

    return Array.from(toolMap.values())
  })

  readonly notFound = computed(() => !this.#providerName() && !!this.provider())

  // constructor() {
  //   super()
  //   effect(() => {
  //     console.log(this.tools(), this.executionService.toolMessages())
  //   })
  // }
}
