import {
  ZardIconComponent,
  ZardButtonComponent,
  XpDialogFrameImports,
  XpDialogActionGroupDirective,
  myRxResource,
  XpSpinComponent
} from '@xpert-ai/headless-ui'
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { interval, Subscription } from 'rxjs'
import { getErrorMessage, IXpert, XpertAgentExecutionService, XpertAgentExecutionStatusEnum } from '../../../@core'
import { XpertAgentExecutionAccordionComponent, XpertAgentExecutionComponent } from '../../xpert'

@Component({
  selector: 'chat-message-execution-panel',
  templateUrl: './execution.component.html',
  host: { class: 'relative flex min-h-0 flex-col' },
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    FormsModule,
    TranslateModule,
    XpSpinComponent,
    XpertAgentExecutionComponent,
    XpertAgentExecutionAccordionComponent,
    ZardButtonComponent,
    ...XpDialogFrameImports,
    XpDialogActionGroupDirective
  ]
})
export class ChatMessageExecutionPanelComponent {
  eXpertAgentExecutionEnum = XpertAgentExecutionStatusEnum

  readonly #data = inject<{ id: string; xpert: IXpert; presentation?: 'dialog' }>(DIALOG_DATA, { optional: true })
  readonly #dialogRef = inject(DialogRef, { optional: true })
  // An embedded panel can inherit its parent's DialogRef.
  readonly inDialog = this.#data?.presentation === 'dialog'
  readonly #executionService = inject(XpertAgentExecutionService)
  readonly #destroyRef = inject(DestroyRef)

  // Inputs
  readonly id = input<string>(this.#data?.id) // ID of XpertAgentExecution
  readonly organizationId = input<string | null>(null)
  readonly xpert = input<Partial<IXpert>>(this.#data?.xpert)

  // Output
  readonly close = output<void>()

  readonly #execution = myRxResource({
    request: () => ({ id: this.id(), organizationId: this.organizationId() }),
    loader: ({ request }) =>
      this.#executionService.getOneLog(request.id, undefined, request.organizationId ?? undefined)
  })

  readonly error = computed(() => getErrorMessage(this.#execution.error()))
  readonly loading = computed(() => this.#execution.status() === 'loading')

  readonly agents = computed(() => {
    if (this.xpert()) {
      return [this.xpert().agent, ...(this.xpert().agents ?? [])]
    }
    return []
  })

  readonly pageType = signal<'primary' | 'members'>('primary')

  readonly execution = computed(() => {
    const execution = this.#execution.value()
    const agents = this.agents()
    return execution
      ? {
          ...execution,
          agent: execution.agent ?? agents.find((node) => node.key === execution.agentKey)
        }
      : null
  })

  readonly executions = computed(() => {
    const agents = this.agents()
    return this.#execution.value()?.subExecutions?.map((exec) => ({
      ...exec,
      agent: exec.agent ?? agents.find((node) => node.key === exec.agentKey)
    }))
  })

  // Polling subscription for real-time status updates
  #pollingSubscription: Subscription | null = null

  constructor() {
    // Watch execution status and start/stop polling accordingly
    effect(() => {
      const execution = this.execution()
      if (execution?.status === XpertAgentExecutionStatusEnum.RUNNING) {
        this.#startPolling()
      } else {
        this.#stopPolling()
      }
    })

    // Stop polling when component is destroyed
    this.#destroyRef.onDestroy(() => {
      this.#stopPolling()
    })
  }

  #startPolling() {
    if (this.#pollingSubscription) {
      return // Already polling
    }
    // Refresh every 2 seconds
    this.#pollingSubscription = interval(2000).subscribe(() => {
      this.#execution.reload()
    })
  }

  #stopPolling() {
    if (this.#pollingSubscription) {
      this.#pollingSubscription.unsubscribe()
      this.#pollingSubscription = null
    }
  }

  onClose() {
    this.close.emit()
    this.#dialogRef?.close()
  }
}
