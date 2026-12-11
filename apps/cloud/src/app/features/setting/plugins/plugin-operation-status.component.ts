import { Component, input } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
import type { PluginOperationStatus } from './plugin-operations.service'

@Component({
  selector: 'xp-plugin-operation-status',
  standalone: true,
  imports: [TranslateModule, ZardIconComponent],
  template: `
    @if (status(); as operation) {
      <div
        role="status"
        aria-live="polite"
        class="mt-2 flex items-start gap-1.5 text-xs"
        [class]="operation.phase === 'failed' ? 'text-text-destructive' : 'text-text-secondary'"
      >
        @if (operation.phase === 'running' || operation.phase === 'applying') {
          <z-icon zType="huge-loader" class="inline-flex size-[1em] animate-spin" aria-hidden="true" />
        }
        <div class="min-w-0">
          <span
            >{{ 'XP.Plugin.Operation_' + operation.kind | translate }} ·
            {{ 'XP.Plugin.OperationPhase_' + operation.phase | translate }}</span
          >
          @if (operation.error) {
            <p class="mt-1 break-words whitespace-pre-wrap">{{ operation.error }}</p>
          }
        </div>
      </div>
    }
  `
})
export class PluginOperationStatusComponent {
  readonly status = input<PluginOperationStatus>()
}
