import { ChangeDetectionStrategy, Component, input, output } from '@angular/core'
import { ReactiveFormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { XpI18nPipe, ZardFormImports, ZardInputDirective, ZardSelectImports } from '@xpert-ai/headless-ui'
import type { ConnectorAuthMethodDefinition } from '@xpert-ai/plugin-sdk/connector'
import {
  type ConnectorCredentialForm,
  connectorCredentialFields,
  isConnectorSecretField
} from './connector-credential-form.util'

@Component({
  standalone: true,
  selector: 'xp-connector-credential-fields',
  imports: [
    ReactiveFormsModule,
    TranslateModule,
    XpI18nPipe,
    ZardInputDirective,
    ...ZardFormImports,
    ...ZardSelectImports
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <form class="grid gap-3" [formGroup]="form()">
      @if (authMethods().length > 1) {
        <z-form-field>
          <z-form-label>{{ 'XP.Xpert.ConnectorAuthenticationMethod' | translate }}</z-form-label>
          <z-select formControlName="authMethodId" (zSelectionChange)="methodChange.emit($event)">
            @for (method of authMethods(); track method.id) {
              <z-select-item [zValue]="method.id">{{ method.label | i18n }}</z-select-item>
            }
          </z-select>
        </z-form-field>
      }
      @for (field of credentialFields(method()); track field.name) {
        @let secret = isSecretField(field);
        <z-form-field>
          <z-form-label>{{ field.label | i18n }}</z-form-label>
          <input
            z-input
            [type]="secret ? 'password' : 'text'"
            [formControlName]="field.name"
            [placeholder]="
              secret && preserveSecrets()
                ? ('XP.Explore.Application.Connectors.LeaveBlankToKeepSecret'
                  | translate: { Default: 'Leave blank only if settings are unchanged' })
                : field.placeholder
                  ? (field.placeholder | i18n)
                  : ''
            "
            [attr.autocomplete]="secret ? 'new-password' : 'off'"
          />
        </z-form-field>
      }
    </form>
  `
})
export class ConnectorCredentialFieldsComponent {
  readonly form = input.required<ConnectorCredentialForm>()
  readonly authMethods = input.required<ConnectorAuthMethodDefinition[]>()
  readonly method = input.required<ConnectorAuthMethodDefinition | null>()
  readonly preserveSecrets = input.required<boolean>()
  readonly methodChange = output<string | number | Array<string | number>>()
  readonly credentialFields = connectorCredentialFields
  readonly isSecretField = isConnectorSecretField
}
