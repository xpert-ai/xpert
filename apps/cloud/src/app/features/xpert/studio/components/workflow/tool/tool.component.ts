import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { EmojiAvatarComponent } from '@cloud/app/@shared/avatar'
import { FFlowModule } from '@foblex/flow'
import { ZardIconComponent, PlusSvgComponent } from '@xpert-ai/headless-ui'
import { myRxResource, XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { getToolLabel, IWFNTool } from 'apps/cloud/src/app/@core'
import { of } from 'rxjs'
import { XpertNodeErrorHandlingComponent } from '../../error-handling/error.component'
import { WorkflowBaseNodeComponent } from '../workflow-base.component'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'

@Component({
  selector: 'xpert-workflow-node-tool',
  templateUrl: './tool.component.html',
  styleUrls: ['./tool.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    FFlowModule,
    ...ZardTooltipImports,
    TranslateModule,
    PlusSvgComponent,
    XpI18nPipe,
    EmojiAvatarComponent,
    XpertNodeErrorHandlingComponent
  ]
})
export class XpertWorkflowNodeToolComponent extends WorkflowBaseNodeComponent {
  // States
  readonly toolEntity = computed(() => this.entity() as IWFNTool)
  readonly errorHandling = computed(() => this.toolEntity()?.errorHandling)
  readonly toolsetId = computed(() => this.toolEntity()?.toolsetId)

  readonly #toolset = myRxResource({
    request: () => this.toolsetId(),
    loader: ({ request }) => {
      if (request) {
        return this.studioService.getToolset(request).toolset$
      }
      return of(null)
    }
  })

  readonly toolset = this.#toolset.value
  readonly loading = computed(() => this.#toolset.status() === 'loading')

  readonly tool = computed(() => {
    const tool = this.toolset()?.tools.find((_) => _.name === this.toolEntity()?.toolName)
    if (tool) {
      return {
        ...tool,
        label: getToolLabel(tool)
      }
    }
    return null
  })
}
