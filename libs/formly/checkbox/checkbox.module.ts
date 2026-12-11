import { NgModule } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormlyModule } from '@ngx-formly/core'
import { ReactiveFormsModule } from '@angular/forms'
import { ZardIconComponent, ZardCheckboxComponent } from '@xpert-ai/headless-ui'
import { XpFormlyCheckboxComponent } from './checkbox.type'
import { TranslateModule } from '@ngx-translate/core'

@NgModule({
  declarations: [XpFormlyCheckboxComponent],
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslateModule,
    ZardCheckboxComponent,
    ZardIconComponent,
    FormlyModule.forChild({
      types: [
        {
          name: 'checkbox',
          component: XpFormlyCheckboxComponent
          // wrappers: ['form-field'],
        },
        {
          name: 'boolean',
          extends: 'checkbox'
        }
      ]
    })
  ]
})
export class XpFormlyCheckboxModule {}
