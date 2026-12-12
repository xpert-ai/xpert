import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { ChatKit } from '@xpert-ai/chatkit-angular'
import { environment } from '@cloud/environments/environment'
import { injectHostedAssistantChatkitControl, sanitizeAssistantFrameUrl } from '../assistant/assistant-chatkit.runtime'

@Component({
  standalone: true,
  selector: 'xp-project-assistant-chat',
  imports: [ChatKit],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full min-h-0 min-w-0' },
  template: `
    @if (control(); as chat) {
      <xpert-chatkit class="block h-full min-h-0" [control]="chat" />
    }
  `
})
export class XpertProjectAssistantChatComponent {
  readonly projectId = input.required<string>()
  readonly projectName = input.required<string>()
  readonly assistantId = input.required<string>()
  readonly name = input.required<string>()

  // The main assistant has its own project conversation,
  // independent of the thread and expert in the surrounding page's URL.
  readonly control = injectHostedAssistantChatkitControl({
    identity: computed(() => `project-assistant:${this.projectId()}:${this.assistantId()}`),
    assistantId: this.assistantId,
    projectId: this.projectId,
    frameUrl: computed(() => sanitizeAssistantFrameUrl(environment.CHATKIT_FRAME_URL)),
    displayMode: 'chat',
    pet: false,
    title: this.name,
    titleKey: 'XP.XProject.MainAssistant.Assistant',
    titleDefault: 'Project assistant',
    header: { enabled: true },
    history: { enabled: true },
    taskSummary: { enabled: true },
    workbench: { enabled: true },
    layout: { maxWidth: '100%' },
    composer: computed(() => ({
      projects: { enabled: true, locked: true, label: this.projectName() },
      connectors: { enabled: true }
    })),
    requestContext: computed(() => ({ env: { projectId: this.projectId() } }))
  })
}
