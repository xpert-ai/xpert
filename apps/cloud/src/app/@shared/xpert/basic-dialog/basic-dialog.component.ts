import { ZardIconComponent, XpDialogFrameImports, ZardButtonComponent } from '@xpert-ai/headless-ui'
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { DragDropModule } from '@angular/cdk/drag-drop'

import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core'
import { FormBuilder, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { RouterModule } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import {
  ICopilotModel,
  injectToastr,
  TAvatar,
  XpertAPIService,
  XpertWorkspaceDataScope
} from 'apps/cloud/src/app/@core'
import { XpertBasicFormComponent } from '../basic-form/basic-form.component'
import { ZardSwitchComponent } from '@xpert-ai/headless-ui'

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    RouterModule,
    DragDropModule,
    XpertBasicFormComponent,
    ZardSwitchComponent
  ],
  selector: 'xpert-basic-dialog',
  templateUrl: 'basic-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: []
})
export class XpertBasicDialogComponent {
  readonly #data = inject<{
    name: string
    avatar: TAvatar
    description: string
    title: string
    copilotModel: ICopilotModel
    workspaceDataScope?: XpertWorkspaceDataScope
    showWorkspaceDataScope?: boolean
  }>(DIALOG_DATA)
  readonly #dialogRef = inject(DialogRef)
  readonly xpertService = inject(XpertAPIService)
  readonly #fb = inject(FormBuilder)
  readonly #toastr = injectToastr()
  readonly showWorkspaceDataScope = this.#data.showWorkspaceDataScope !== false

  readonly formGroup = this.#fb.group({
    name: this.#data.name,
    avatar: this.#data.avatar,
    description: this.#data.description,
    title: this.#data.title,
    copilotModel: this.#data.copilotModel,
    isolateWorkspaceData: this.#data.workspaceDataScope === 'user'
  })

  get name() {
    return this.formGroup.value.name
  }
  set name(value) {
    this.formGroup.patchValue({ name: value })
  }

  get avatar() {
    return this.formGroup.value.avatar
  }
  set avatar(value) {
    this.formGroup.patchValue({ avatar: value })
  }

  get copilotModel() {
    return this.formGroup.value.copilotModel
  }
  set copilotModel(value) {
    this.formGroup.patchValue({ copilotModel: value })
  }

  get title() {
    return this.formGroup.value.title
  }
  set title(value) {
    this.formGroup.patchValue({ title: value })
  }

  get description() {
    return this.formGroup.value.description
  }
  set description(value) {
    this.formGroup.patchValue({ description: value })
  }

  close() {
    this.#dialogRef.close()
  }

  apply() {
    const { isolateWorkspaceData, ...basic } = this.formGroup.getRawValue()
    this.#dialogRef.close({
      ...basic,
      workspaceDataScope: isolateWorkspaceData ? 'user' : 'shared'
    })
  }
}
