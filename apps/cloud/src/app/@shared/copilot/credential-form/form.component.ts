import { DragDropModule } from '@angular/cdk/drag-drop'
import { CdkMenuModule } from '@angular/cdk/menu'

import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core'
import { FormBuilder, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { isNil } from '@xpert-ai/contracts'
import {
  ZardFormImports,
  ZardInputDirective,
  ZardTooltipImports,
  ZardRadioGroupComponent,
  ZardRadioComponent,
  ZardSwitchComponent
} from '@xpert-ai/headless-ui'
import { XpDensityDirective, XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { NgxControlValueAccessor } from 'ngxtension/control-value-accessor'
import {
  AI_MODEL_TYPE_VARIABLE,
  AiModelTypeEnum,
  CredentialFormSchema,
  CredentialFormTypeEnum,
  ParameterType
} from '../../../@core'
import { ZardSelectImports } from '@xpert-ai/headless-ui'

/**
 * @todo Use JSON Schema to implement
 */
@Component({
  standalone: true,
  selector: 'copilot-credential-form',
  templateUrl: './form.component.html',
  styleUrls: ['./form.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    CdkMenuModule,
    DragDropModule,
    ...ZardTooltipImports,
    ZardInputDirective,
    ZardRadioGroupComponent,
    ZardRadioComponent,
    ZardSwitchComponent,
    ...ZardFormImports,
    XpDensityDirective,
    XpI18nPipe,
    ...ZardSelectImports
  ],
  hostDirectives: [NgxControlValueAccessor]
})
export class CopilotCredentialFormComponent {
  eCredentialFormTypeEnum = CredentialFormTypeEnum
  eParameterType = ParameterType

  readonly #translate = inject(TranslateService)
  readonly #fb = inject(FormBuilder)
  readonly #i18n = new XpI18nPipe()
  protected cva = inject<NgxControlValueAccessor<Partial<Record<string, any>> | null>>(NgxControlValueAccessor)

  // Inputs
  readonly credentialFormSchemas = input<CredentialFormSchema[]>([])
  readonly allowSecretReveal = input(false)
  readonly revealedSecrets = signal<ReadonlySet<string>>(new Set())
  readonly modelType = input<AiModelTypeEnum>()

  // Models
  readonly credentials = computed(() => this.cva.value$() ?? {})

  readonly credentialSchemas = computed(() => {
    return (this.credentialFormSchemas() ?? [])
      .filter((credential) =>
        credential.show_on
          ? credential.show_on.every((item) =>
              item.variable === AI_MODEL_TYPE_VARIABLE
                ? item.value === this.modelType()
                : this.credentials()?.[item.variable] === item.value
            )
          : true
      )
      .map((credential) => {
        if (credential.options) {
          return {
            ...credential,
            options: credential.options.filter((option) => {
              if (option.show_on) {
                return option.show_on.every((item) =>
                  item.variable === AI_MODEL_TYPE_VARIABLE
                    ? item.value === this.modelType()
                    : this.credentials()?.[item.variable] === item.value
                )
              }
              return true
            })
          }
        }
        return credential
      })
  })

  readonly #invalid = computed(() => {
    return this.credentialSchemas()
      .filter((credential) => credential.required)
      .some((credential) => isNil(this.cva.value$()?.[credential.variable]))
  })

  // Attrs
  get invalid() {
    return this.#invalid()
  }

  constructor() {
    // Waiting NgxControlValueAccessor has been initialized
    setTimeout(() => {
      if (this.cva.value$() === null) {
        const defaultValues = (this.credentialFormSchemas() ?? []).reduce(
          (acc, credential) => {
            if (!isNil(credential.default)) {
              acc[credential.variable] = credential.default
            }
            return acc
          },
          {} as Record<string, any>
        )
        // Waiting all controls have been initialized then update the default value, because other's value$() will be undefined (not null) when updated
        setTimeout(() => {
          this.cva.writeValue(defaultValues)
        })
      }
    })
  }

  toggleSecret(name: string) {
    this.revealedSecrets.update((current) => {
      const next = new Set(current)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  // The select control accepts string/number identities; schema values also include booleans.
  selectedOption(credential: CredentialFormSchema): number | null {
    const index =
      credential.options?.findIndex((option) => option.value === this.credentials()[credential.variable]) ?? -1
    return index < 0 ? null : index
  }

  selectOption(credential: CredentialFormSchema, index: unknown) {
    if (typeof index !== 'number') return
    const option = credential.options?.[index]
    if (option) this.updateValue(credential.variable, option.value)
  }

  updateValue(name: string, value: any) {
    this.cva.value$.update((credentials) => {
      return {
        ...credentials,
        [name]: value
      }
    })
  }
}
