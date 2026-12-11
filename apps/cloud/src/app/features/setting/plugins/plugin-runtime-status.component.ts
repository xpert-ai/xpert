import { Component, inject } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'

@Component({
  selector: 'xp-plugin-runtime-status',
  standalone: true,
  imports: [TranslateModule, ZardIconComponent],
  host: { class: 'contents' },
  templateUrl: './plugin-runtime-status.component.html'
})
export class PluginRuntimeStatusComponent {
  readonly runtimeRestart = inject(PluginRuntimeRestartService)
  readonly applyingDescription =
    'API replicas are restarting in background batches for {{pluginNames}}. You can continue using this page.'
  readonly restartDescription = 'Plugin changes for {{pluginNames}} are staged.'
}
