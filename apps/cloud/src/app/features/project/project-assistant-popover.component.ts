import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild
} from '@angular/core'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { rxResource } from '@angular/core/rxjs-interop'
import { firstValueFrom, map } from 'rxjs'
import type { IXpertProject, TXpertProjectAccessSummary } from '@xpert-ai/contracts'
import { ZardButtonComponent, ZardIconComponent } from '@xpert-ai/headless-ui'
import { getErrorMessage } from '@cloud/app/@core'
import { EmojiAvatarComponent } from '@cloud/app/@shared/avatar'
import { XpertProjectApiService } from './project-api.service'
import { XpertProjectAssistantChatComponent } from './project-assistant-chat.component'

@Component({
  standalone: true,
  selector: 'xp-project-assistant-popover',
  imports: [
    TranslateModule,
    ZardButtonComponent,
    ZardIconComponent,
    EmojiAvatarComponent,
    XpertProjectAssistantChatComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      #trigger
      z-button
      zType="outline"
      type="button"
      class="rounded-full pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      popovertarget="project-main-assistant"
      aria-haspopup="dialog"
      [attr.aria-expanded]="visible()"
      [zDisabled]="!canRead()"
      [attr.aria-label]="'XP.XProject.MainAssistant.Assistant' | translate"
      [title]="'XP.XProject.MainAssistant.Assistant' | translate"
    >
      <z-icon zType="huge-message" aria-hidden="true" />
      <span class="hidden @min-[35rem]/project:inline">{{ 'XP.XProject.MainAssistant.Assistant' | translate }}</span>
    </button>

    <!-- A native popover keeps the ChatKit iframe mounted when dismissed. -->
    <section
      #panel
      id="project-main-assistant"
      popover="auto"
      role="dialog"
      aria-labelledby="main-assistant-title"
      (beforetoggle)="onToggle($event)"
      (window:resize)="position()"
      class="fixed inset-auto m-0 w-[min(32rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-popover p-0 text-popover-foreground shadow-xl"
      [style.top.px]="top()"
      [style.right.px]="right()"
      [style.height]="'min(42rem, calc(100dvh - ' + top() + 'px - 1rem))'"
    >
      <div class="flex h-full min-w-0 flex-col">
        <header class="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2">
          <div class="min-w-0 flex-1">
            <h2 id="main-assistant-title" class="truncate text-base font-medium">
              {{ 'XP.XProject.MainAssistant.Assistant' | translate }}
            </h2>
            @if (selecting()) {
              <p class="mt-1 text-sm text-muted-foreground">{{ 'XP.XProject.MainAssistant.Choose' | translate }}</p>
            }
          </div>
          @if (assistantId() && canChoose()) {
            <button type="button" z-button zType="ghost" zSize="sm" [zDisabled]="saving()" (click)="toggleChooser()">
              {{ (choosing() ? 'XP.XProject.MainAssistant.Back' : 'XP.XProject.MainAssistant.Change') | translate }}
            </button>
          }
          <button
            type="button"
            z-button
            zType="ghost"
            zSize="icon"
            class="shrink-0"
            [attr.aria-label]="'XP.XProject.MainAssistant.CloseAssistant' | translate"
            (click)="close()"
          >
            <z-icon zType="huge-close" aria-hidden="true" />
          </button>
        </header>
        @if (error(); as message) {
          <div
            role="alert"
            class="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3 text-sm text-destructive"
          >
            <span class="min-w-0 flex-1 break-words">{{ message }}</span>
            @if (!saveError()) {
              <button z-button zType="outline" zSize="sm" type="button" (click)="retry()">
                {{ 'XP.XProject.RetryProject' | translate }}
              </button>
            }
          </div>
        }
        @if (loading()) {
          <p role="status" class="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            <z-icon zType="huge-loader" class="size-4 animate-spin" aria-hidden="true" />
            {{ 'XP.XProject.ProjectChatLoading' | translate }}
          </p>
        } @else if (selecting() && !list.error()) {
          <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
            @if (!canChoose()) {
              <p class="p-4 text-sm text-muted-foreground">{{ 'XP.XProject.MainAssistant.AskManager' | translate }}</p>
            }
            @for (expert of experts(); track expert.id) {
              <button
                type="button"
                class="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left enabled:hover:bg-muted focus-visible:outline-ring disabled:opacity-50"
                [disabled]="!canChoose() || saving()"
                (click)="choose(expert.id)"
              >
                <emoji-avatar
                  [avatar]="expert.avatar"
                  [fallbackLabel]="expert.title || expert.name"
                  xs
                  class="size-9 shrink-0 overflow-hidden rounded-full"
                />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-base font-medium">{{ expert.title || expert.name }}</span>
                  <span class="mt-1 block truncate text-sm text-muted-foreground">
                    {{ expert.description || ('XP.XProject.MainAssistant.SetAssistant' | translate) }}
                  </span>
                </span>
                <z-icon zType="huge-message" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
            } @empty {
              <p class="p-4 text-sm text-muted-foreground">{{ 'XP.XProject.NoProjectExperts' | translate }}</p>
            }
            @if (saving()) {
              <p role="status" class="p-3 text-sm text-muted-foreground">
                {{ 'XP.XProject.MainAssistant.Saving' | translate }}
              </p>
            }
          </div>
        } @else if (assistantId() && !canUse()) {
          <p class="p-4 text-sm text-muted-foreground">{{ 'XP.XProject.MainAssistant.ChatUnavailable' | translate }}</p>
        }
        @if (currentBot(); as bot) {
          <div class="min-h-0 flex-1" [class.hidden]="selecting()" [attr.inert]="selecting() ? '' : null">
            <xp-project-assistant-chat
              [projectId]="project().id"
              [projectName]="project().name"
              [assistantId]="bot.id"
              [name]="bot.name"
            />
          </div>
        }
      </div>
    </section>
  `
})
export class XpertProjectAssistantPopoverComponent {
  readonly project = input.required<IXpertProject>()
  readonly access = input.required<TXpertProjectAccessSummary | null>()
  readonly opened = output<void>()
  readonly visible = signal(false)
  readonly top = signal(0)
  readonly right = signal(0)
  readonly trigger = viewChild.required('trigger', { read: ElementRef<HTMLButtonElement> })
  readonly panel = viewChild.required('panel', { read: ElementRef<HTMLElement> })
  readonly #api = inject(XpertProjectApiService)
  readonly #destroy = inject(DestroyRef)
  readonly #translate = inject(TranslateService)
  readonly canRead = computed(() => !!this.access()?.capabilities.canRead)
  readonly canChoose = computed(() => this.canRead() && !!this.access()?.capabilities.canManage)
  readonly canUse = computed(() => this.canRead() && !!this.access()?.capabilities.canUse)
  readonly saving = signal(false)
  readonly saveError = signal('')
  readonly choosing = signal(false)

  // Keep the chat alive while closed. A new project or a loss of access invalidates its binding.
  readonly #visited = signal<string | null>(null)
  readonly #scope = computed(() =>
    this.canRead() && this.#visited() === this.project().id ? this.project().id : undefined
  )
  readonly #main = rxResource({
    params: this.#scope,
    stream: ({ params }) => this.#api.defaultAssistant(params)
  })
  readonly assistantId = computed(() => (this.#main.hasValue() ? this.#main.value().assistantId : undefined))
  readonly selecting = computed(
    () => this.assistantId() === null || (!!this.assistantId() && this.canChoose() && this.choosing())
  )
  readonly list = rxResource({
    params: () => (this.selecting() ? this.#scope() : undefined),
    stream: ({ params }) => this.#api.boundExperts(params)
  })
  readonly experts = computed(() => (this.list.hasValue() ? this.list.value().items : []))
  readonly #bot = rxResource({
    params: () => {
      const id = this.assistantId()
      const projectId = this.#scope()
      return id && projectId && this.canUse() ? { id, projectId } : undefined
    },
    stream: ({ params: { id, projectId } }) =>
      this.#api.projectExpert(projectId, id).pipe(
        map((bot) => {
          if (bot.id !== id || bot.assistantId !== id || typeof bot.name !== 'string') {
            throw new Error(this.#translate.instant('XP.XProject.MainAssistant.Unavailable'))
          }
          return bot
        })
      )
  })
  readonly currentBot = computed(() => (this.canUse() && this.#bot.hasValue() ? this.#bot.value() : null))
  readonly loading = computed(
    () => this.#main.isLoading() || (this.selecting() ? this.list.isLoading() : this.#bot.isLoading())
  )
  readonly error = computed(() => {
    const reason = this.#main.error() ?? (this.selecting() ? this.saveError() || this.list.error() : this.#bot.error())
    return reason ? getErrorMessage(reason) : ''
  })

  constructor() {
    effect(() => {
      if (this.visible() && !this.#scope()) this.close()
    })
  }

  position() {
    if (!this.visible()) return
    const anchor = this.trigger().nativeElement.getBoundingClientRect()
    this.top.set(Math.round(anchor.bottom) + 8)
    this.right.set(Math.max(16, Math.round(window.innerWidth - anchor.right)))
  }

  onToggle(event: Event) {
    const open = 'newState' in event && event.newState === 'open'
    this.visible.set(open)
    if (!open) return
    if (this.#visited() !== this.project().id) {
      this.choosing.set(false)
      this.saveError.set('')
      this.#visited.set(this.project().id)
    }
    this.position()
    this.opened.emit()
  }

  close() {
    this.panel().nativeElement.hidePopover()
    this.trigger().nativeElement.focus({ preventScroll: true })
  }

  retry() {
    if (this.#main.error()) this.#main.reload()
    else if (this.selecting()) this.list.reload()
    else this.#bot.reload()
  }

  toggleChooser() {
    if (!this.canChoose() || !this.assistantId() || this.saving()) return
    this.saveError.set('')
    this.choosing.update((value) => !value)
  }

  async choose(id: string) {
    const projectId = this.#scope()
    if (
      !projectId ||
      !this.canChoose() ||
      !this.selecting() ||
      this.saving() ||
      !this.experts().some((x) => x.id === id)
    )
      return
    this.saving.set(true)
    this.saveError.set('')
    try {
      const result = await firstValueFrom(this.#api.setDefaultAssistant(projectId, id))
      if (this.#destroy.destroyed || this.#scope() !== projectId) return
      this.#main.set(result)
      this.choosing.set(false)
    } catch (reason) {
      if (!this.#destroy.destroyed && this.#scope() === projectId) this.saveError.set(getErrorMessage(reason))
    } finally {
      this.saving.set(false)
    }
  }
}
