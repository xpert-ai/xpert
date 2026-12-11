import { ChangeDetectionStrategy, Component, input, output } from '@angular/core'
import { ChecklistItem } from '@cloud/app/@core/state'
import { ZardIconComponent, XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'xp-checklist',
  templateUrl: 'checklist.component.html',
  styleUrls: ['checklist.component.scss'],
  imports: [ZardIconComponent, TranslateModule, XpI18nPipe],
  host: {
    class: 'xp-checklist'
  }
})
export class ChecklistComponent {
  // Inputs
  readonly checklist = input<ChecklistItem[]>()

  // Outputs
  readonly clickItem = output<ChecklistItem>()
}
