import {
  ZardIconComponent,
  ZardButtonComponent,
  XpDialogFrameImports,
  XpDialogActionGroupDirective,
  FileTypePipe
} from '@xpert-ai/headless-ui'

import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { DragDropModule } from '@angular/cdk/drag-drop'
import { CdkMenuModule } from '@angular/cdk/menu'

import { Component, inject, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { DateRelativePipe, injectToastr, TFile } from '../../../@core'

@Component({
  standalone: true,
  selector: 'chat-files-dialog',
  templateUrl: `files-dialog.component.html`,
  imports: [
    ZardIconComponent,
    FormsModule,
    DragDropModule,
    CdkMenuModule,
    TranslateModule,
    DateRelativePipe,
    FileTypePipe,
    ZardButtonComponent,
    ...XpDialogFrameImports,
    XpDialogActionGroupDirective
  ]
})
export class ChatFilesDialogComponent {
  readonly #data = inject<{ files: TFile[] }>(DIALOG_DATA)
  readonly #dialogRef = inject(DialogRef)
  readonly #toastr = injectToastr()

  readonly files = signal(this.#data.files)

  preview(file: TFile) {
    this.#dialogRef.close(file)
  }

  download(file) {
    // Check if the URL is available
    const fileUrl = file.url
    if (fileUrl) {
      // Open the URL in a new tab
      window.open(fileUrl, '_blank')
    } else {
      console.error('No URL available to open.')
    }
  }

  close() {
    this.#dialogRef.close()
  }
}
