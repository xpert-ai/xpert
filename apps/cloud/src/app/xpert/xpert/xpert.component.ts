import { toXpertOpenerPrompt } from '@xpert-ai/contracts'
import { DragDropModule } from '@angular/cdk/drag-drop'
import { Dialog } from '@angular/cdk/dialog'
import { CdkListboxModule } from '@angular/cdk/listbox'
import { CdkMenuModule } from '@angular/cdk/menu'

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  HostListener,
  input,
  inject,
  model,
  signal,
  output,
  DestroyRef,
  viewChild
} from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { Router, RouterModule } from '@angular/router'
import { ZardIconComponent, DisappearBL, IfAnimation, SlideUpDownAnimation } from '@xpert-ai/headless-ui'
import { isNil } from '@xpert-ai/contracts'
import { TranslateModule } from '@ngx-translate/core'
import { derivedAsync } from 'ngxtension/derived-async'
import { injectParams } from 'ngxtension/inject-params'
import { EmojiAvatarComponent } from '../../@shared/avatar'
import { XpertParametersCardComponent } from '../../@shared/xpert'
import { ChatCanvasComponent } from '../canvas/canvas.component'
import { ChatInputComponent } from '../chat-input/chat-input.component'
import { IXpert, Store } from '@cloud/app/@core/state'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { UserPipe } from '../../@shared/pipes'
import { ChatService } from '../chat.service'
import { XpertHomeService } from '../home.service'
import { ChatConversationComponent } from '../conversation/conversation.component'
import { debounceTime, fromEvent } from 'rxjs'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
import { registerWorkbenchFileOpenCommand } from '../../features/assistant/workbench-file-open-client-command'
import { registerWorkbenchNavigationOpenCommand } from '../../features/assistant/workbench-navigation-open-client-command'
import { openWorkbenchFilePreviewDialog } from '../../features/assistant/workbench-file-preview-dialog.component'

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    RouterModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    CdkListboxModule,
    CdkMenuModule,
    DragDropModule,
    ...ZardTooltipImports,
    EmojiAvatarComponent,
    XpertParametersCardComponent,
    ChatInputComponent,
    ChatCanvasComponent,
    UserPipe,
    ChatConversationComponent
  ],
  selector: 'xpert-webapp',
  templateUrl: './xpert.component.html',
  styleUrl: 'xpert.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [IfAnimation, DisappearBL, SlideUpDownAnimation]
})
export class XpertChatAppComponent {
  readonly #store = inject(Store)
  readonly chatService = inject(ChatService)
  readonly homeService = inject(XpertHomeService)
  readonly #elementRef = inject(ElementRef)
  readonly #destroyRef = inject(DestroyRef)
  readonly #clientCommands = inject(ViewClientCommandRegistry)
  readonly #dialog = inject(Dialog)
  readonly #router = inject(Router)

  readonly idleLayout = input<'xpert' | 'welcome'>('xpert')
  readonly paramRole = injectParams('name')
  readonly paramConvId = injectParams('id')

  // Outputs
  readonly openHistories = output()

  // Children
  readonly convComponent = viewChild('conversation', { read: ChatConversationComponent })

  // States
  readonly userSignal = toSignal(this.#store.user$)
  readonly conversationId = this.chatService.conversationId
  readonly messages = this.chatService.messages

  readonly routeXpert = derivedAsync(() => {
    const slug = this.paramRole()
    return slug && slug !== 'common' ? this.homeService.getXpert(slug) : null
  })
  readonly xpert = computed(() => {
    const paramRole = this.paramRole()
    const routeXpert = this.routeXpert()
    const currentXpert = this.chatService.xpert()

    if (routeXpert) {
      return routeXpert
    }

    if (paramRole === 'common' || !!this.conversationId()) {
      return currentXpert
    }

    // Keep the xpert seeded from route.data while the async route lookup is still resolving.
    if (paramRole && currentXpert?.slug === paramRole) {
      return currentXpert
    }

    return null
  })

  readonly features = computed(() => this.xpert()?.features)
  readonly opener = computed(() => this.features()?.opener)
  readonly starters = computed(() => {
    if (this.opener()?.enabled) {
      return this.opener()?.questions?.map(toXpertOpenerPrompt)
    }
    return this.xpert()?.starters?.map(toXpertOpenerPrompt)
  })

  readonly primaryAgent = computed(() => this.xpert()?.agent)
  readonly parameters = computed(() => {
    if (this.idleLayout() === 'welcome') {
      return null
    }

    return (
      this.xpert()?.agentConfig?.parameters ??
      (this.primaryAgent()?.options?.hidden ? null : this.primaryAgent()?.parameters)
    )
  })
  readonly parametersValue = model<Record<string, unknown>>()

  readonly parameterInvalid = computed(() => {
    return this.parameters()?.some((param) => !param.optional && isNil(this.parametersValue()?.[param.name]))
  })

  readonly canvasOpened = computed(() => this.homeService.canvasOpened()?.opened)
  readonly conversationTitle = this.homeService.conversationTitle

  readonly isBottom = signal(true)

  readonly greeting = computed(() => {
    const now = new Date()
    const hours = now.getHours()
    let greeting = 'Good'

    if (hours >= 5 && hours < 12) {
      greeting = 'Good morning'
    } else if (hours >= 12 && hours < 18) {
      greeting = 'Good afternoon'
    } else if (hours >= 18 && hours < 22) {
      greeting = 'Good evening'
    }

    return greeting
  })

  constructor() {
    const unregisterFileOpen = registerWorkbenchFileOpenCommand(this.#clientCommands, {
      openFile: (file) => {
        openWorkbenchFilePreviewDialog(this.#dialog, file)
      }
    })
    const unregisterNavigationOpen = registerWorkbenchNavigationOpenCommand(this.#clientCommands, {
      navigate: (commands, options) => this.#router.navigate(commands, options)
    })

    effect(() => {
      const resolvedXpert = this.xpert()

      if (!resolvedXpert && this.paramRole() && this.paramRole() !== 'common' && !this.paramConvId()) {
        return
      }

      this.chatService.xpert.set(resolvedXpert)
      // this.homeService.xpert.set(this.xpert())
    })

    effect(() => {
      this.paramRole()
      // Reset staged parameters when switching role in "new chat" context.
      if (!this.paramConvId()) {
        this.parametersValue.set({})
      }
    })

    effect(() => {
      if (this.parametersValue()) {
        this.chatService.parametersValue.set(this.parametersValue())
      }
    })

    effect(() => {
      const conv = this.chatService.conversation()
      if (conv?.id) {
        const xpertId = conv.xpertId ?? ''
        this.homeService.conversations.update((state) => {
          const items = state[xpertId]?.items ?? []
          const index = items.findIndex((_) => _.id === conv.id)
          if (index > -1) {
            items[index] = {
              ...items[index],
              ...conv
            }
          } else {
            items.push(conv)
          }
          return {
            ...state,
            [xpertId]: {
              ...(state[xpertId] ?? {}),
              items: [...items]
            }
          }
        })
      }
    })

    effect(() => {
      // Follow the latest news
      if ((this.messages() || this.convComponent()?.suggestionQuestions()) && this.isBottom()) {
        this.scrollBottom(true)
      }
    })

    this.#destroyRef.onDestroy(() => {
      unregisterFileOpen()
      unregisterNavigationOpen()
      this.homeService.canvasOpened.set(null)
    })

    fromEvent(this.#elementRef.nativeElement, 'scroll')
      .pipe(debounceTime(2000), takeUntilDestroyed())
      .subscribe((event) => {
        this.onScroll(event as Event)
      })
  }

  newConv() {
    this.chatService.newConv()
  }

  newXpertConv(xpert?: IXpert) {
    this.parametersValue.set({})
    xpert ??= this.xpert() ?? this.chatService.xpert()
    this.chatService.newConv(xpert)
  }

  openConversations() {
    this.openHistories.emit()
  }

  onAsked(content: string) {
    setTimeout(() => {
      this.scrollBottom(true)
    }, 100)
  }

  scrollBottom(smooth: boolean) {
    setTimeout(() => {
      this.#elementRef.nativeElement.scrollTo({
        top: this.#elementRef.nativeElement.scrollHeight,
        left: 0,
        behavior: smooth ? 'smooth' : 'instant'
      })
    }, 100)
  }

  onScroll(event: Event) {
    // Handle the scroll event
    const container = this.#elementRef.nativeElement
    this.isBottom.set(container.scrollTop + container.clientHeight >= container.scrollHeight - 20)
  }

  @HostListener('window:keydown', ['$event'])
  handleKeyboardEvent(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
      event.preventDefault() // Prevent the default action
      this.openConversations() // Execute the openConversations method
    } else if ((event.metaKey || event.ctrlKey) && event.key === 'j') {
      event.preventDefault() // Prevent the default action
      this.newXpertConv() // Execute the newXpertConv method
    }
  }
}
