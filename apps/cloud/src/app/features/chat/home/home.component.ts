import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NavigationEnd, Router, RouterModule } from '@angular/router'
import { routeAnimations } from '@xpert-ai/headless-ui'
import { filter, map, startWith } from 'rxjs/operators'
import { AiFeatureEnum, Store } from '../../../@core'
import { XpertHomeService } from '../../../xpert'
import { BosiFacade } from '../bosi/bosi.facade'
import { ChatHomeService } from '../home.service'

@Component({
  standalone: true,
  imports: [RouterModule],
  selector: 'xp-chat-home',
  templateUrl: './home.component.html',
  styleUrl: 'home.component.scss',
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    BosiFacade,
    ChatHomeService,
    {
      provide: XpertHomeService,
      useExisting: ChatHomeService
    }
  ]
})
export class ChatHomeComponent {
  readonly #router = inject(Router)
  readonly #store = inject(Store)

  readonly currentPage = signal<{ type?: 'project' | 'conversation'; id?: string }>({})
  readonly historyExpanded = signal(true)

  readonly currentUrl = toSignal(
    this.#router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      startWith(null),
      map(() => normalizeChatRoute(this.#router.url))
    ),
    { initialValue: normalizeChatRoute(this.#router.url) }
  )
  readonly featureContextHydrated = toSignal(this.#store.featureContextHydrated$, {
    initialValue: this.#store.featureContextHydrated
  })
  readonly featureContextHydrationLoading = toSignal(this.#store.featureContextHydrationLoading$, {
    initialValue: this.#store.featureContextHydrationLoading
  })

  constructor() {
    effect(() => {
      if (
        !this.featureContextHydrated() ||
        this.featureContextHydrationLoading() ||
        !isBosiRoute(this.currentUrl()) ||
        this.bosiEnabled()
      ) {
        return
      }

      void this.#router.navigateByUrl('/explore')
    })
  }

  private bosiEnabled() {
    return (
      this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT) &&
      this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT_BOSI)
    )
  }
}

function normalizeChatRoute(url: string) {
  const [pathname] = (url || '/chat').split('?')
  if (!pathname || pathname === '/') {
    return '/chat'
  }

  return pathname.endsWith('/') && pathname.length > 1 ? pathname.slice(0, -1) : pathname
}

function isBosiRoute(url: string) {
  return /^\/chat\/bosi(?:\/|$)/.test(normalizeChatRoute(url))
}
