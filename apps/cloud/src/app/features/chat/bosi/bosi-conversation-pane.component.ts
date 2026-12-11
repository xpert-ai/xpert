import { ChangeDetectionStrategy, Component, inject, Injectable, input } from '@angular/core'
import type { BosiConversationScope } from '@xpert-ai/contracts'
import {
  ViewClientCommandRegistry,
  ViewClientCommandHandler,
  ViewClientCommandContext
} from '../../../@shared/view-extension/view-client-command-registry.service'
import { WORKBENCH_CHAT_FACADE } from '../workbench-chat/workbench-chat.facade'
import { BosiConversationDetailComponent } from './bosi-conversation-detail.component'
import { BOSI_CONVERSATION_SCOPE } from './bosi-conversation-scope'
import { BosiScopedConversationFacade } from './bosi-scoped-conversation.facade'
import { BosiSkillTrialIntentService } from './bosi-skill-trial-intent.service'
import { BosiWorkbenchViewUrlState, BOSI_WORKBENCH_ROUTE_ACTIVE } from './bosi-workbench-view-url-state.service'

@Injectable()
class ScopedConversationCommands extends ViewClientCommandRegistry {
  private readonly parent = inject(ViewClientCommandRegistry, { skipSelf: true })
  private readonly facade = inject(BosiScopedConversationFacade)
  override register(key: string, handler: ViewClientCommandHandler) {
    return this.parent.register(key, handler, () => this.facade.isCurrentRoute())
  }
  override execute(key: string, payload: unknown, context: ViewClientCommandContext) {
    return this.parent.execute(key, payload, context)
  }
}

@Injectable()
class ScopedSkillTrialIntent extends BosiSkillTrialIntentService {
  private readonly parent = inject(BosiSkillTrialIntentService, { skipSelf: true })
  private readonly facade = inject(BosiScopedConversationFacade)
  override peek() {
    return this.facade.active() && this.facade.scope() === 'task' ? this.parent.peek() : null
  }
  override consume() {
    return this.peek() ? this.parent.consume() : null
  }
  override set(intent: Parameters<BosiSkillTrialIntentService['set']>[0]) {
    this.parent.set(intent)
  }
  override clear() {
    this.parent.clear()
  }
}

@Component({
  standalone: true,
  selector: 'xp-bosi-conversation-pane',
  imports: [BosiConversationDetailComponent],
  providers: [
    { provide: BOSI_CONVERSATION_SCOPE, useFactory: () => inject(BosiConversationPaneComponent).scope },
    BosiScopedConversationFacade,
    { provide: WORKBENCH_CHAT_FACADE, useExisting: BosiScopedConversationFacade },
    { provide: ViewClientCommandRegistry, useClass: ScopedConversationCommands },
    { provide: BosiSkillTrialIntentService, useClass: ScopedSkillTrialIntent },
    {
      provide: BOSI_WORKBENCH_ROUTE_ACTIVE,
      useFactory: () => {
        const facade = inject(BosiScopedConversationFacade)
        return () => facade.isCurrentRoute()
      }
    },
    BosiWorkbenchViewUrlState
  ],
  template: '<xp-bosi-conversation-detail />',
  host: { class: 'block h-full' },
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class BosiConversationPaneComponent {
  readonly scope = input.required<BosiConversationScope>()
}

/** The parent shell owns the mounted chat panes so route switches retain composer state. */
@Component({ standalone: true, template: '' })
export class BosiConversationRouteComponent {}
