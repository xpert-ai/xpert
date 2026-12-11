import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { ChangeDetectionStrategy, Component } from '@angular/core'

@Component({
  standalone: true,
  imports: [ZardIconComponent],
  selector: 'xp-chat-new-chat-svg',
  template: `<z-icon zType="huge-new-message" style="width: 24px; height: 24px" aria-hidden="true" />`,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChatNewChatComponent {}
