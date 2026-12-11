import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { StateVariableSelectComponent } from '@cloud/app/@shared/agent'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { CopilotModelSelectComponent } from '@cloud/app/@shared/copilot'
import { JSONSchemaFormComponent } from '@cloud/app/@shared/forms'
import { ZardIconComponent, attrModel, linkedModel, XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import {
  AiModelTypeEnum,
  IWFNKnowledgeBase,
  IWFNUnderstanding,
  IWorkflowNode,
  KnowledgebaseService,
  ModelFeature,
  WorkflowNodeTypeEnum
} from 'apps/cloud/src/app/@core'
import { XpertStudioApiService } from '../../../domain'
import { XpertWorkflowBaseComponent } from '../workflow-base.component'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'

@Component({
  selector: 'xpert-workflow-understanding',
  templateUrl: './understanding.component.html',
  styleUrls: ['./understanding.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    FormsModule,
    ...ZardTooltipImports,
    TranslateModule,
    XpI18nPipe,
    JSONSchemaFormComponent,
    StateVariableSelectComponent,
    CopilotModelSelectComponent,
    IconComponent
  ]
})
export class XpertWorkflowUnderstandingComponent extends XpertWorkflowBaseComponent {
  eModelType = AiModelTypeEnum
  eModelFeature = ModelFeature

  readonly studioService = inject(XpertStudioApiService)
  readonly knowledgebaseAPI = inject(KnowledgebaseService)

  // Inputs
  readonly entity = input<IWorkflowNode>()

  // States
  readonly workspaceId = computed(() => this.xpert()?.workspaceId)
  readonly understanding = linkedModel({
    initialValue: null,
    compute: () => this.entity() as IWFNUnderstanding,
    update: (value) => {
      this.studioService.updateWorkflowNode(this.key(), (entity) => {
        return value
      })
    }
  })

  readonly input = attrModel(this.understanding, 'input')
  readonly visionModel = attrModel(this.understanding, 'visionModel')
  readonly provider = attrModel(this.understanding, 'provider')
  readonly understandingStrategies = toSignal(this.knowledgebaseAPI.understandingStrategies$)
  readonly #understandingStrategy = computed(() =>
    this.understandingStrategies()?.find((item) => item.meta.name === this.provider())
  )
  readonly understandingStrategy = computed(() => this.#understandingStrategy()?.meta)
  readonly requireVisionModel = computed(() => this.#understandingStrategy()?.requireVisionModel)
  readonly understandingConfigSchema = computed(() => this.understandingStrategy()?.configSchema || null)
  readonly understandingConfig = attrModel(this.understanding, 'config')

  readonly knowledgebaseNode = computed(
    () =>
      this.nodes().find((node) => node.type === 'workflow' && node.entity.type === WorkflowNodeTypeEnum.KNOWLEDGE_BASE)
        ?.entity as IWFNKnowledgeBase
  )
  readonly kbVisionModel = computed(() => this.knowledgebaseNode()?.visionModel)
}
