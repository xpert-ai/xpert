import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { StateVariableSelectComponent } from '@cloud/app/@shared/agent'
import { JSONSchemaFormComponent } from '@cloud/app/@shared/forms'
import { ZardIconComponent, SafePipe } from '@xpert-ai/headless-ui'
import { attrModel, linkedModel, XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { IWFNChunker, IWorkflowNode, KnowledgebaseService } from 'apps/cloud/src/app/@core'
import { XpertStudioApiService } from '../../../domain'
import { XpertWorkflowBaseComponent } from '../workflow-base.component'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'
@Component({
  selector: 'xpert-workflow-chunker',
  templateUrl: './chunker.component.html',
  styleUrls: ['./chunker.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    FormsModule,
    ...ZardTooltipImports,
    TranslateModule,
    SafePipe,
    XpI18nPipe,
    JSONSchemaFormComponent,
    StateVariableSelectComponent,
    IconComponent
  ]
})
export class XpertWorkflowChunkerComponent extends XpertWorkflowBaseComponent {
  readonly studioService = inject(XpertStudioApiService)
  readonly knowledgebaseAPI = inject(KnowledgebaseService)

  // Inputs
  readonly entity = input<IWorkflowNode>()

  // States
  readonly workspaceId = computed(() => this.xpert()?.workspaceId)
  readonly chunker = linkedModel({
    initialValue: null,
    compute: () => this.entity() as IWFNChunker,
    update: (value) => {
      this.studioService.updateWorkflowNode(this.key(), (entity) => {
        return value
      })
    }
  })

  readonly input = attrModel(this.chunker, 'input')
  readonly provider = attrModel(this.chunker, 'provider')
  readonly chunkerStrategies = toSignal(this.knowledgebaseAPI.textSplitterStrategies$)
  readonly chunkerStrategy = computed(() => this.chunkerStrategies()?.find((item) => item.name === this.provider()))
  readonly chunkerConfigSchema = computed(() => this.chunkerStrategy()?.configSchema || null)
  readonly chunkerConfig = attrModel(this.chunker, 'config')
}
