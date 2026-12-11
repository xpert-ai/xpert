import { ZardIconComponent, ZardButtonComponent, XpDialogFrameImports } from '@xpert-ai/headless-ui'

import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { DragDropModule } from '@angular/cdk/drag-drop'
import { CdkMenuModule } from '@angular/cdk/menu'

import { Component, inject, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { injectToastr } from '../../../@core'
import { ChatFileListComponent } from '../file-list/file-list.component'

@Component({
  standalone: true,
  selector: 'chat-conversation-files',
  templateUrl: `conversation-files.component.html`,
  imports: [
    ZardIconComponent,
    FormsModule,
    DragDropModule,
    CdkMenuModule,
    TranslateModule,
    ChatFileListComponent,
    ZardButtonComponent,
    ...XpDialogFrameImports
  ]
})
export class ChatConversationFilesComponent {
  readonly #data = inject<{ projectId?: string; conversationId: string }>(DIALOG_DATA)
  readonly #dialogRef = inject(DialogRef)
  readonly #toastr = injectToastr()

  readonly request = signal(this.#data)
  readonly projectId = signal(this.#data.projectId)
  readonly conversationId = signal(this.#data.conversationId)

  close() {
    this.#dialogRef.close()
  }
}
