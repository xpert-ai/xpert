import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { ChangeDetectionStrategy, Component } from '@angular/core'

@Component({
  standalone: true,
  imports: [ZardIconComponent],
  selector: 'xp-chat-hidden-svg',
  template: `<z-icon zType="huge-eye-off" class="h-5 w-5 shrink-0" aria-hidden="true" />`,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChatHiddenComponent {}
