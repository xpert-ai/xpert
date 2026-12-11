import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { ChangeDetectionStrategy, Component } from '@angular/core'

@Component({
  standalone: true,
  imports: [ZardIconComponent],
  selector: 'xp-chat-sidemenu-svg',
  template: `<z-icon
    zType="huge-panel-left"
    class="icon-xl-heavy"
    style="width: 24px; height: 24px"
    aria-hidden="true"
  />`,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChatSideMenuComponent {}
