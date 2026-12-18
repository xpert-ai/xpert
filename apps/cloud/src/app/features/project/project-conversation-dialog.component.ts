import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core'
import { Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { ChatKit } from '@xpert-ai/chatkit-angular'
import { openConversation } from '../../@shared/notifications/open-conversation'
import { SharedTranscriptFrameComponent } from '../../shared-conversation/shared-transcript-frame.component'
import { catchError, exhaustMap, of, timer, type Observable } from 'rxjs'
import type { ConversationShareSnapshot, IChatConversation, IXpertProject } from '@xpert-ai/contracts'
import { ZardIconComponent, ZardButtonComponent, XpDialogFrameImports } from '@xpert-ai/headless-ui'
import { environment } from '@cloud/environments/environment'
import { injectHostedAssistantChatkitControl, sanitizeAssistantFrameUrl } from '../assistant/assistant-chatkit.runtime'

export type XpertProjectConversationDialogData = {
  projectId: string
  project?: IXpertProject | null
  conversation: IChatConversation
  executionId?: string | null
  transcript?: () => Observable<ConversationShareSnapshot>
}

@Component({
  standalone: true,
  selector: 'xp-project-conversation-dialog',
  imports: [
    SharedTranscriptFrameComponent,
    ZardIconComponent,
    ...XpDialogFrameImports,
    CommonModule,
    TranslateModule,
    ChatKit,
    ZardButtonComponent
  ],
  template: `
    <section xpDialogLayout="wide" class="h-[min(82vh,760px)] max-h-[calc(100vh-32px)]">
      <header xpDialogHeader>
        <h2 xpDialogHeading>
          {{ conversation.title || ('XP.XProject.UntitledConversation' | translate) }}
        </h2>
        <p xpDialogDescription>
          {{ 'XP.XProject.ConversationDetail' | translate }}
        </p>
        @if (transcript) {
          <span class="text-xs text-text-tertiary">{{ 'ProjectShare.ReadOnly' | translate }}</span>
        } @else {
          <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-text-tertiary">
            <span class="max-w-[18rem] truncate font-mono" [title]="conversation.id"
              >{{ 'XP.XProject.ConversationId' | translate }}: {{ shortId(conversation.id) }}</span
            >
            <span class="max-w-[18rem] truncate font-mono" [title]="conversation.threadId || ''"
              >{{ 'XP.XProject.Thread' | translate }}: {{ shortId(conversation.threadId) }}</span
            >
            @if (identity() && projectId && initialThread()) {
              <button z-button zType="outline" type="button" (click)="openWorkbench()">
                {{ 'XP.XProject.OpenInWorkbench' | translate }}
              </button>
            }
            @if (executionId()) {
              <span class="max-w-[18rem] truncate font-mono" [title]="executionId() || ''"
                >{{ 'XP.XProject.ExecutionId' | translate }}: {{ shortId(executionId()) }}</span
              >
            }
          </div>
        }
        <button
          z-button
          zType="ghost"
          zSize="icon"
          xpDialogCloseButton
          type="button"
          [attr.aria-label]="'XP.XProject.Close' | translate"
          [title]="'XP.XProject.Close' | translate"
          (click)="close()"
        >
          <z-icon zType="huge-close" aria-hidden="true" />
        </button>
      </header>

      <div xpDialogBody>
        @if (transcript) {
          <div class="h-full min-h-0 overflow-y-auto px-4 py-3">
            @if (transcript | async; as history) {
              @if (history === 'unavailable') {
                <p role="alert">{{ 'ProjectShare.HistoryUnavailable' | translate }}</p>
              } @else if (history.messages.length) {
                <xp-shared-transcript-frame [snapshot]="history" />
              } @else {
                <p class="text-center text-sm text-text-tertiary">{{ 'ProjectShare.EmptyHistory' | translate }}</p>
              }
            } @else {
              <p role="status">{{ 'XP.XProject.LoadingConversations' | translate }}</p>
            }
          </div>
        } @else if (!assistantId()) {
          <div class="flex h-full min-h-0 flex-col items-center justify-center px-6 text-center">
            <z-icon
              zType="huge-chat-off"
              class="inline-flex size-[1em] text-3xl text-text-tertiary"
              aria-hidden="true"
            />
            <p class="mt-3 text-sm font-medium text-text-primary">
              {{ 'XP.XProject.ProjectConversationExpertUnavailable' | translate }}
            </p>
            <p class="mt-1 max-w-sm text-xs text-text-secondary">
              {{ 'XP.XProject.ProjectConversationExpertUnavailableDesc' | translate }}
            </p>
          </div>
        } @else if (control(); as chatkitControl) {
          <xpert-chatkit class="block h-full min-h-0" [control]="chatkitControl" />
        } @else {
          <div class="flex h-full min-h-0 items-center justify-center text-sm text-text-secondary">
            {{ 'XP.XProject.ProjectChatLoading' | translate }}
          </div>
        }
      </div>
    </section>
  `,
  host: { class: 'block h-full min-h-0 min-w-0' },
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertProjectConversationDialogComponent {
  readonly #router = inject(Router)
  readonly data = inject<XpertProjectConversationDialogData>(DIALOG_DATA)
  readonly #dialogRef = inject<DialogRef<void>>(DialogRef)
  readonly conversation = this.data.conversation
  readonly executionId = signal(this.data.executionId?.trim() || this.conversation.executions?.[0]?.id || null)
  readonly projectId = this.data.projectId.trim()
  readonly assistantId = computed(() => {
    const conversationAssistantId = this.conversation.xpertId?.trim()
    return conversationAssistantId || null
  })
  readonly identity = computed(() => {
    const conversationId = this.conversation.id.trim()
    const assistantId = this.assistantId()
    return conversationId && assistantId
      ? `project-conversation:${this.projectId}:${conversationId}:${assistantId}`
      : null
  })
  readonly initialThread = signal<string | null>(this.conversation.threadId?.trim() || null)
  readonly requestContext = computed(() => ({
    env: {
      projectId: this.projectId,
      conversationId: this.conversation.id,
      ...(this.conversation.threadId ? { threadId: this.conversation.threadId } : {}),
      ...(this.executionId() ? { executionId: this.executionId() } : {})
    }
  }))
  readonly chatkitFrameUrl = computed(() => sanitizeAssistantFrameUrl(environment.CHATKIT_FRAME_URL))
  // Reauthorize the visible history before the shared renderer's 70-second lease expires.
  readonly transcript = this.data.transcript
    ? timer(0, 60000).pipe(
        exhaustMap(this.data.transcript),
        catchError(() => of('unavailable' as const))
      )
    : null
  readonly control = this.transcript
    ? () => null
    : injectHostedAssistantChatkitControl({
        identity: this.identity,
        assistantId: this.assistantId,
        projectId: computed(() => this.projectId || null),
        frameUrl: this.chatkitFrameUrl,
        requestContext: this.requestContext,
        composer: computed(() => ({
          projects: {
            enabled: true,
            locked: true,
            label: this.data.project?.name || this.projectId
          },
          connectors: { enabled: true }
        })),
        initialThread: this.initialThread,
        layout: { maxWidth: '100%' },
        titleKey: 'XP.XProject.ConversationDetail',
        titleDefault: 'Conversation detail'
      })

  async openWorkbench() {
    const assistantId = this.assistantId()
    const threadId = this.initialThread()
    const conversationId = this.conversation.id.trim()
    if (this.transcript || !assistantId || !threadId || !conversationId || !this.projectId) return
    const opened = await openConversation(
      this.#router,
      { type: 'open_conversation', assistantId, threadId, conversationId },
      this.projectId
    )
    if (opened) this.close()
  }

  close() {
    this.#dialogRef.close()
  }

  shortId(value?: string | null) {
    const normalized = value?.trim()
    return normalized && normalized.length > 16
      ? `${normalized.slice(0, 8)}...${normalized.slice(-6)}`
      : normalized || '-'
  }
}
