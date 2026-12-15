import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal
} from '@angular/core'
import { DatePipe, JsonPipe } from '@angular/common'
import { RouterLink } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import type { IXpertToolset } from '@xpert-ai/contracts'
import type { McpToolChanges, McpToolVersion } from '@cloud/app/@core/services/xpert-toolset.service'
import { XpertToolsetService } from '@cloud/app/@core'
import { Subscription, timer, switchMap } from 'rxjs'

@Component({
  selector: 'xp-mcp-upgrade',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule, DatePipe, JsonPipe, RouterLink, ZardButtonComponent],
  templateUrl: './upgrade.component.html'
})
export class McpUpgradeComponent {
  private readonly api = inject(XpertToolsetService)
  readonly item = input.required<IXpertToolset>()
  readonly status = model.required<McpToolVersion>()
  readonly saved = output<void>()
  readonly result = linkedSignal<McpToolChanges>(() => {
    this.item()
    return null
  })
  readonly expanded = linkedSignal<string>(() => {
    this.result()
    return ''
  })
  readonly busy = signal<'check' | 'upgrade' | null>(null)
  readonly upgraded = signal(false)
  readonly error = signal(false)
  readonly manualOnly = signal(false)
  private request: Subscription
  private watch: Subscription

  constructor() {
    effect((onCleanup) => {
      this.item()
      this.busy.set(null)
      this.upgraded.set(false)
      this.error.set(false)
      this.manualOnly.set(false)
      onCleanup(() => {
        this.request?.unsubscribe()
        this.watch?.unsubscribe()
      })
    })
  }

  check() {
    this.run('check')
  }

  upgrade() {
    this.run('upgrade')
  }

  private run(action: 'check' | 'upgrade') {
    if (this.busy()) return
    const item = this.item()
    this.request?.unsubscribe()
    this.watch?.unsubscribe()
    this.busy.set(action)
    this.error.set(false)
    this.upgraded.set(false)
    this.manualOnly.set(false)
    const request = action === 'check' ? this.api.checkMcpTools(item) : this.api.upgradeMcpTools(item)
    this.request = request.subscribe({
      next: (result: McpToolVersion | McpToolChanges) => {
        if (this.item() !== item) return
        this.busy.set(null)
        this.status.set(result)
        if ('changes' in result) {
          this.result.set(result)
          this.listen(item)
        } else {
          this.result.set(null)
          this.upgraded.set(true)
          this.saved.emit()
        }
      },
      error: () => {
        if (this.item() === item) {
          this.error.set(true)
          this.busy.set(null)
        }
      }
    })
  }

  private listen(item: IXpertToolset) {
    this.watch = timer(750)
      .pipe(switchMap(() => this.api.watchMcp(item)))
      .subscribe({
        next: (event) => {
          if (item !== this.item()) return
          if (event.changed) this.check()
          else if (event.supported) this.listen(item)
          else this.manualOnly.set(true)
        },
        error: () => this.manualOnly.set(true)
      })
  }
}
