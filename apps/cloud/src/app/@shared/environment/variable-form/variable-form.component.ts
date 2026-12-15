import { Component, inject, output, input, effect } from '@angular/core'
import { FormBuilder, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ZardIconComponent, XpI18nPipe } from '@xpert-ai/headless-ui'
import { ZardSelectImports } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { TEnvironmentVariable, VariableOperationEnum } from '../../../@core/types'
import { VariableTypeOptions } from '../types'

@Component({
  standalone: true,
  imports: [ZardIconComponent, FormsModule, ReactiveFormsModule, TranslateModule, XpI18nPipe, ...ZardSelectImports],
  selector: 'xpert-env-variable-form',
  templateUrl: 'variable-form.component.html',
  styleUrls: ['variable-form.component.scss']
})
export class XpertEnvVariableFormComponent {
  eVariableOperationEnum = VariableOperationEnum
  readonly VariableTypeOptions = VariableTypeOptions

  readonly #fb = inject(FormBuilder)

  // Inputs
  readonly variable = input<TEnvironmentVariable>()

  // Outputs
  readonly saved = output<any>()
  readonly cancel = output<void>()

  readonly form = this.#fb.group<TEnvironmentVariable>({
    name: null,
    type: null,
    value: null,
    owner: null
  })

  get type() {
    return this.form.value.type
  }

  constructor() {
    effect(() => {
      if (this.variable()) {
        this.form.patchValue(this.variable() as any)
      }
    })
  }
}
