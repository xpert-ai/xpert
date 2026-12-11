import { Component, inject } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent, XpDialogFrameImports, ZardButtonComponent } from '@xpert-ai/headless-ui'
import { IXpert } from '../../../@core'
import { EmojiAvatarComponent } from '../../avatar/emoji-avatar/avatar.component'
import { KnowledgebaseCardComponent } from '../../copilot'
import { ToolsetCardComponent } from '../toolset-card/toolset.component'

import { Z_MODAL_DATA, ZardDialogRef, ZardDialogService } from '@xpert-ai/headless-ui'
@Component({
  standalone: true,
  selector: 'xp-about-xpert',
  templateUrl: './about-xpert.component.html',
  styleUrls: ['about-xpert.component.scss'],
  imports: [
    ZardIconComponent,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    KnowledgebaseCardComponent,
    ToolsetCardComponent,
    EmojiAvatarComponent
  ]
})
export class AboutXpertComponent {
  private readonly _dialog = inject(ZardDialogService)
  readonly #dialogRef = inject(ZardDialogRef)
  private readonly _data = inject<{ xpert: IXpert }>(Z_MODAL_DATA)

  get xpert() {
    return this._data.xpert
  }

  close() {
    this.#dialogRef.close()
  }

  onStart(statement: string): void {
    this.#dialogRef.close(statement)
  }
}
