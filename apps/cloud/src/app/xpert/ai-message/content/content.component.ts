import { toObservable } from '@angular/core/rxjs-interop'
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core'
import { CONTEXT_COMPRESSION_COMPONENT_TYPE, DateRelativePipe } from '@cloud/app/@core'
import { TMessageContentComplex, TMessageContentText } from '@cloud/app/@core/types'
import { Copy2Component } from '@cloud/app/@shared/common'
import { ZardIconComponent, listEnterAnimation } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { MarkdownModule } from 'ngx-markdown'
import { ChatContextCompressionChunkComponent } from '@cloud/app/@shared/chat/context-compression/context-compression.component'
import { ChatService } from '../../chat.service'
import { ChatComponentMessageComponent } from '../../component-message'
import { TCopilotChatMessage } from '../../types'
import { ChatMessageDashboardComponent } from '../dashboard/dashboard.component'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'
import { splitStreamingMarkdown } from './streaming-markdown'
@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    TranslateModule,
    MarkdownModule,
    ...ZardTooltipImports,
    DateRelativePipe,
    Copy2Component,
    ChatContextCompressionChunkComponent,
    ChatComponentMessageComponent,
    ChatMessageDashboardComponent
  ],
  selector: 'chat-message-content',
  templateUrl: './content.component.html',
  styleUrl: 'content.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [listEnterAnimation]
})
export class ChatMessageContentComponent {
  readonly chatService = inject(ChatService)

  readonly message = input<TCopilotChatMessage>()
  readonly content = input<TMessageContentComplex>()
  readonly last = input<boolean>()
  readonly collapse = input<boolean>()
  readonly agentOutput = input<boolean>(false)
  readonly contextCompressionComponentType = CONTEXT_COMPRESSION_COMPONENT_TYPE

  readonly submessage = computed(() => this.content())
  readonly text = computed(() => (this.content()?.type === 'text' ? (<TMessageContentText>this.content()).text : ''))

  readonly status = computed(() => this.message()?.status)
  readonly answering = computed(() => this.chatService.answering() && ['thinking', 'answering'].includes(this.status()))
  private frozenText = ''
  readonly frozenBlocks = signal<string[]>([])
  readonly streaming = signal('')

  private textSubscription = toObservable(this.text).subscribe({
    next: (text) => {
      if (this.answering()) {
        const restText = text.startsWith(this.frozenText) ? text.slice(this.frozenText.length) : text
        const { frozenBlocks, frozenText, streaming } = splitStreamingMarkdown(restText)
        if (frozenBlocks.length) {
          this.frozenBlocks.update((state) => [...state, ...frozenBlocks])
          this.frozenText += frozenText
        }
        this.streaming.set(streaming)
      } else {
        this.frozenBlocks.set([text])
        this.frozenText = text
        this.streaming.set('')
      }
    }
  })

  onCopy(copyButton) {
    copyButton.copied = true
    setTimeout(() => {
      copyButton.copied = false
    }, 3000)
  }
}
