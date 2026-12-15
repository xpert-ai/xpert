import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { AiFeatureEnum, Store } from '@cloud/app/@core'
import { RouterLink } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import {
  ZardButtonComponent,
  ZardIconComponent,
  ZardMenuImports,
  ZardTabNavBarDirective,
  ZardTabNavLinkDirective,
  ZardTabNavPanelComponent
} from '@xpert-ai/headless-ui'
import { exploreLinks, type ExploreLink, type ExploreSection } from './explore-navigation'

@Component({
  selector: 'xp-explore-navigation',
  standalone: true,
  imports: [
    RouterLink,
    TranslateModule,
    ZardButtonComponent,
    ZardIconComponent,
    ...ZardMenuImports,
    ZardTabNavBarDirective,
    ZardTabNavLinkDirective,
    ZardTabNavPanelComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block @container/explore min-h-0 min-w-0 flex-1 overflow-auto bg-background text-foreground'
  },
  template: `
    <main class="mx-auto w-full max-w-screen-2xl px-4 pb-8 @xl/explore:px-6 @4xl/explore:px-9">
      <header class="sticky top-0 z-10 bg-background pt-5 @xl/explore:pt-7">
        <div class="mb-4 flex min-w-0 flex-wrap items-center gap-3 @xl/explore:gap-5">
          <h1 class="w-full text-xl font-semibold tracking-tight @xl/explore:w-auto @xl/explore:text-2xl">
            {{ 'XP.Explore.Directory.Title' | translate }}
          </h1>
          <div class="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-3">
            <ng-content select="[exploreTools]" />
          </div>
        </div>
        <div class="hidden @xl/explore:block">
          <nav
            z-tab-nav-bar
            [tabPanel]="panel"
            [attr.aria-label]="'XP.Explore.Directory.Type' | translate"
            class="mb-0 w-full gap-2 overflow-x-auto"
            alignTabs="start"
            stretchTabs="false"
            disableRipple
          >
            @for (link of links(); track link.id) {
              <a
                z-tab-link
                [active]="section() === link.id"
                routerLink="/explore"
                [queryParams]="params(link)"
                class="whitespace-nowrap focus-visible:ring-inset"
              >
                {{ link.label | translate }}
              </a>
            }
          </nav>
        </div>
        <div class="pb-1 @xl/explore:hidden">
          <button
            z-button
            type="button"
            zType="outline"
            zSize="lg"
            z-menu
            [zMenuTriggerFor]="menu"
            zPlacement="bottomLeft"
            class="max-w-full cursor-pointer gap-2"
          >
            <span class="sr-only">{{ 'XP.Explore.Directory.Type' | translate }}</span>
            {{ current().label | translate }}
            <z-icon zType="huge-chevron-down" zSize="sm" />
          </button>
        </div>
      </header>
      <z-tab-nav-panel #panel class="relative pt-4" [attr.aria-label]="current().label | translate">
        <ng-content />
      </z-tab-nav-panel>
    </main>
    <ng-template #menu>
      <div z-menu-content class="w-56 max-w-[90vw]">
        @for (link of links(); track link.id) {
          <a
            z-menu-item
            routerLink="/explore"
            [queryParams]="params(link)"
            [attr.aria-current]="section() === link.id ? 'page' : null"
            class="aria-[current=page]:font-medium"
          >
            <z-icon [zType]="link.icon" /> {{ link.label | translate }}
            @if (section() === link.id) {
              <z-icon class="ml-auto" zType="huge-check" zSize="sm" />
            }
          </a>
        }
      </div>
    </ng-template>
  `
})
export class ExploreNavigationComponent {
  readonly section = input.required<ExploreSection>()
  readonly #store = inject(Store)
  readonly #hydrated = toSignal(this.#store.featureContextHydrated$, {
    initialValue: this.#store.featureContextHydrated
  })
  readonly marketplace = computed(
    () => this.#hydrated() && this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT_MARKETPLACE)
  )
  readonly connectorWorkspaceId = input<string | null>(null)
  readonly search = input('')
  readonly current = computed(() => exploreLinks[this.section()])
  readonly links = computed(() => {
    const { all, experts, applications, templates, skills, connectors } = exploreLinks
    return this.marketplace() ? [all, experts, applications, templates, skills, connectors] : [skills, connectors]
  })

  params(link: ExploreLink) {
    return {
      ...link.params,
      ...(this.search() ? { search: this.search() } : {}),
      ...(link.id === 'connectors' && this.connectorWorkspaceId() ? { workspaceId: this.connectorWorkspaceId() } : {})
    }
  }
}
