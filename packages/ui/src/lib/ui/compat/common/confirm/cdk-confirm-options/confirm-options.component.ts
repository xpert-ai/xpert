import { ZardIconComponent } from '../../../../../components/icon'
import { DragDropModule } from '@angular/cdk/drag-drop'
import { ZardButtonComponent, XpDialogFrameImports } from '../../../../../components'

import { A11yModule } from '@angular/cdk/a11y'
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'

import { Component, inject, signal } from '@angular/core'
import { FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { FormlyFieldConfig, FormlyModule } from '@ngx-formly/core'
import { TranslateModule } from '@ngx-translate/core'

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    DragDropModule,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    A11yModule,
    FormsModule,
    ReactiveFormsModule,
    FormlyModule,
    TranslateModule
  ],
  selector: 'cdk-confirm-options',
  templateUrl: './confirm-options.component.html',
  host: {
    class: 'block min-w-0'
  }
})
export class CdkConfirmOptionsComponent<T> {
  readonly data = inject<{ formFields: FormlyFieldConfig[]; information: string; value: T }>(DIALOG_DATA)
  readonly dialogRef = inject(DialogRef)

  formGroup = new FormGroup({})
  model = {}
  options = {}

  readonly fields = signal(this.data.formFields)

  constructor() {
    Object.assign(this.model, this.data.value ?? {})
  }

  onModelChange(event) {
    // console.log(event)
  }

  cancel() {
    this.dialogRef.close()
  }

  apply() {
    this.dialogRef.close(this.model)
  }
}

export function injectConfirmOptions() {
  const dialog = inject(Dialog)

  return <T>(info: { formFields: FormlyFieldConfig[]; information?: string; value?: T }) => {
    return dialog.open<T>(CdkConfirmOptionsComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)',
      data: info
    }).closed
  }
}
