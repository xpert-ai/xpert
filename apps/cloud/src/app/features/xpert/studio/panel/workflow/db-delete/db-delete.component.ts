import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, Component, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { CopilotPromptEditorComponent } from '@cloud/app/@shared/copilot'
import { ZardIconComponent, attrModel, linkedModel } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { IWFNDBDelete, IWFNDBSql } from 'apps/cloud/src/app/@core'
import { XpertWorkflowPanelDBBaseComponent } from '../db/db.component'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'
@Component({
  selector: 'xp-workflow-panel-db-delete',
  templateUrl: './db-delete.component.html',
  styleUrls: ['./db-delete.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    CommonModule,
    FormsModule,
    ...ZardTooltipImports,
    TranslateModule,
    CopilotPromptEditorComponent
  ]
})
export class XpertWorkflowPanelDBDeleteComponent extends XpertWorkflowPanelDBBaseComponent {
  // States
  readonly dbDeleteEntity = linkedModel<IWFNDBDelete>({
    initialValue: null,
    compute: () => this.entity() as IWFNDBDelete,
    update: (value) => {
      this.studioService.updateWorkflowNode(this.key(), (entity) => {
        return value
      })
    }
  })

  readonly dbDeleteExpand = signal(false)

  readonly toggleDBDeleteExpand = () => {
    this.dbDeleteExpand.update((expand) => !expand)
  }
}
