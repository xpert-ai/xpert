import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, model } from '@angular/core'
import { FormsModule } from '@angular/forms'
import {
  getVariableSchema,
  injectToastr,
  IteratingIndexParameterName,
  IteratingItemParameterName,
  IWFNIterating,
  IWorkflowNode,
  TWorkflowVarGroup,
  TXpertTeamNode,
  WorkflowNodeTypeEnum,
  XpertAgentExecutionStatusEnum,
  XpertAPIService
} from '@cloud/app/@core'
import { StateVariableSelectComponent, TXpertVariablesOptions } from '@cloud/app/@shared/agent'
import { XpSelectComponent } from '@cloud/app/@shared/common'
import { ZardIconComponent, TSelectOption } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { XpertStudioApiService } from '../../../domain'
import { XpertStudioComponent } from '../../../studio.component'
import { XpertWorkflowBaseComponent } from '../workflow-base.component'
import { attrModel, linkedModel } from '@xpert-ai/headless-ui'
import { ZardSliderComponent, ZardSwitchComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'
import type { ZardSliderValue } from '@xpert-ai/headless-ui'
@Component({
  selector: 'xpert-studio-panel-workflow-iterating',
  templateUrl: './iterating.component.html',
  styleUrls: ['./iterating.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    FormsModule,
    ...ZardTooltipImports,
    TranslateModule,
    XpSelectComponent,
    StateVariableSelectComponent,
    ZardSliderComponent,
    ZardSwitchComponent
  ],
  host: {
    tabindex: '-1'
  }
})
export class XpertStudioPanelWorkflowIteratingComponent extends XpertWorkflowBaseComponent {
  eXpertAgentExecutionEnum = XpertAgentExecutionStatusEnum
  eWorkflowNodeTypeEnum = WorkflowNodeTypeEnum

  readonly elementRef = inject(ElementRef)
  readonly xpertStudioComponent = inject(XpertStudioComponent)
  readonly studioService = inject(XpertStudioApiService)
  readonly xpertService = inject(XpertAPIService)
  readonly #toastr = injectToastr()
  readonly ItemParmaName = IteratingItemParameterName

  // Inputs
  readonly entity = input<IWorkflowNode>()

  // States
  readonly workspaceId = computed(() => this.xpert()?.workspaceId)
  readonly iteratingEntity = computed(() => this.entity() as IWFNIterating)
  readonly iterating = linkedModel({
    initialValue: null,
    compute: () => this.entity() as IWFNIterating,
    update: (value) => {
      this.studioService.updateWorkflowNode(this.key(), (entity) => {
        return value
      })
    }
  })
  readonly inputVariable = computed(() => this.iteratingEntity()?.inputVariable)
  readonly parallel = computed(() => this.iteratingEntity()?.parallel)
  readonly maximum = computed(() => this.iteratingEntity()?.maximum)
  readonly errorMode = computed(() => this.iteratingEntity()?.errorMode)

  readonly inputParams = attrModel(this.iterating, 'inputParams')
  readonly outputParams = attrModel(this.iterating, 'outputParams')

  readonly errorModeOptions: TSelectOption<IWFNIterating['errorMode']>[] = [
    {
      value: 'terminate',
      label: {
        en_US: 'Terminate on error',
        zh_Hans: '错误时终止'
      }
    },
    {
      value: 'ignore',
      label: {
        en_US: 'Ignore error and continue',
        zh_Hans: '忽略错误并继续'
      }
    },
    {
      value: 'remove',
      label: {
        en_US: 'Remove error output',
        zh_Hans: '移除错误输出'
      }
    }
  ]

  readonly draft = this.studioService.viewModel
  readonly subAgentKey = computed(() => {
    return this.draft()?.connections.find((_) => _.type === 'agent' && _.from === this.entity()?.key)?.to
  })
  readonly subAgent = computed(() => {
    return this.draft()?.nodes.find((_) => _.type === 'agent' && _.key === this.subAgentKey())
  })

  // readonly variables = model<TWorkflowVarGroup[]>()
  readonly inputVariableItem = computed(() => getVariableSchema(this.variables(), this.inputVariable()).variable?.item)
  readonly restInputParams = computed(() =>
    this.inputParams()?.filter(
      (p) =>
        p.name !== IteratingIndexParameterName &&
        p.name !== IteratingItemParameterName &&
        !this.inputVariableItem()?.some((_) => _.name === p.name)
    )
  )

  readonly subXpertKey = computed(
    () => this.draft()?.connections.find((_) => _.type === 'xpert' && _.from === this.iteratingEntity()?.key)?.to
  )
  readonly subXpert = computed(
    () =>
      this.draft()?.nodes.find((_) => _.type === 'xpert' && _.key === this.subXpertKey()) as TXpertTeamNode & {
        type: 'xpert'
      }
  )
  readonly subXpertAgentKey = computed(() => this.subXpert()?.entity.agent?.key)

  readonly subVarOptions = computed<TXpertVariablesOptions>(() => {
    return {
      xpertId: this.subXpertKey() ?? this.xpertId(),
      agentKey: this.subXpertAgentKey() ?? this.subAgentKey(),
      type: 'output',
      environmentId: this.studioService.environmentId(),
      connections: this.connections()
    }
  })

  // System variables
  readonly SYSTEM_VARIABLES = [IteratingIndexParameterName, IteratingItemParameterName]

  constructor() {
    super()

    // effect(() => {
    //   console.log(this.inputVariableItem(), this.variables(), this.subVariables())
    // })
  }

  updateEntity(name: string, value: string | number) {
    this.studioService.updateWorkflowNode(this.key(), (entity) => {
      return {
        ...entity,
        [name]: value
      } as IWorkflowNode
    })
  }

  updateMaximum(value: ZardSliderValue) {
    this.updateEntity('maximum', this.sliderValue(value))
  }

  addInput() {
    this.inputParams.update((params) => [...(params ?? []), { name: null, variable: '' }])
  }

  getInputParam(name: string) {
    return this.inputParams()?.find((_) => _.name === name)?.variable
  }

  updateInputParam(name: string, variable: string) {
    this.inputParams.update((params) => {
      params ??= []
      const index = params?.findIndex((_) => _.name === name)
      if (index > -1) {
        params[index] = {
          name,
          variable
        }
      } else {
        params.push({
          name,
          variable
        })
      }
      return [...params]
    })
  }

  updateRestInputParam(item: NonNullable<IWFNIterating['inputParams']>[number], variable: string) {
    this.inputParams.update((params) => {
      params ??= []
      const index = params.findIndex((param) => param === item)
      if (index > -1) {
        params[index] = {
          ...params[index],
          variable
        }
      }
      return [...params]
    })
  }

  updateInputParamName(name: string, newName: string) {
    this.inputParams.update((params) => {
      params ??= []
      const index = params?.findIndex((_) => _.name === name)
      if (index > -1) {
        params[index] = {
          ...params[index],
          name: newName
        }
      }
      return [...params]
    })
  }

  updateRestInputParamName(item: NonNullable<IWFNIterating['inputParams']>[number], newName: string) {
    this.inputParams.update((params) => {
      params ??= []
      const index = params.findIndex((param) => param === item)
      if (index > -1) {
        params[index] = {
          ...params[index],
          name: newName
        }
      }
      return [...params]
    })
  }

  removeInputParam(name: string) {
    this.inputParams.update((params) => {
      return params?.filter((_) => _.name !== name)
    })
  }

  removeRestInputParam(item: NonNullable<IWFNIterating['inputParams']>[number]) {
    this.inputParams.update((params) => {
      return params?.filter((param) => param !== item)
    })
  }

  addOutput() {
    this.outputParams.update((params) => [...(params ?? []), { name: '', variable: '' }])
  }

  updateOutput(index: number, name: string, value: string) {
    this.outputParams.update((state) => {
      state[index] = {
        ...state[index],
        [name]: value
      }
      return [...state]
    })
  }

  updateOutputVar(index: number, value: string) {
    const type = value ? getVariableSchema(this.variables(), value).variable?.type : null
    this.outputParams.update((state) => {
      state[index] = {
        ...state[index],
        variable: value,
        type
      }
      return [...state]
    })
  }

  removeOutputParam(name: string) {
    this.outputParams.update((params) => {
      return params?.filter((_) => _.name !== name)
    })
  }

  private sliderValue(value: ZardSliderValue) {
    return typeof value === 'number' ? value : value[0]
  }
}
