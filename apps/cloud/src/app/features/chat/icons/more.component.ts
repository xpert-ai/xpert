import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { ChangeDetectionStrategy, Component } from '@angular/core'

@Component({
  standalone: true,
  imports: [ZardIconComponent],
  selector: 'xp-chat-more-svg',
  template: `<z-icon zType="huge-more" class="icon-md" style="width: 24px; height: 24px" aria-hidden="true" />`,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChatMoreComponent {}
