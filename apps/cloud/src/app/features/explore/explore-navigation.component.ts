import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { exploreLinks, type ExploreSection } from './explore-navigation'

@Component({
  selector: 'xp-explore-navigation',
  standalone: true,
  imports: [RouterLink, TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block @container/explore min-h-0 min-w-0 flex-1 overflow-auto bg-background text-foreground'
  },
  template: `
    <main class="mx-auto w-full max-w-screen-2xl">
      <div class="px-4 @xl/explore:px-6 @4xl/explore:px-9">
        <header
          class="sticky top-0 z-10 flex min-w-0 flex-wrap items-center gap-3 bg-background pt-5 pb-4 @xl/explore:gap-5 @xl/explore:pt-7"
        >
          <h1 class="w-full text-xl font-medium @xl/explore:w-auto">
            {{ title() | translate }}
          </h1>
          <div class="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-3 empty:hidden">
            <ng-content select="[exploreTools]" />
          </div>
        </header>
        @if (showTabs()) {
          <nav
            role="tablist"
            class="mb-4 flex min-w-0 gap-1 overflow-x-auto border-b border-border/70"
            [attr.aria-label]="'XP.Explore.NavigationLabel' | translate"
          >
            @for (link of tabs(); track link.id) {
              <a
                role="tab"
                [routerLink]="['/explore']"
                [queryParams]="link.params"
                [attr.aria-selected]="section() === link.id"
                [attr.aria-current]="section() === link.id ? 'page' : null"
                class="shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors hover:text-foreground"
                [class.border-primary]="section() === link.id"
                [class.border-transparent]="section() !== link.id"
                [class.text-foreground]="section() === link.id"
                [class.text-muted-foreground]="section() !== link.id"
                [class.ml-auto]="link.id === 'all'"
              >
                {{ link.label | translate }}
              </a>
            }
          </nav>
        }
      </div>
      <div class="relative min-h-0 min-w-0">
        <ng-content />
      </div>
    </main>
  `
})
export class ExploreNavigationComponent {
  readonly section = input.required<ExploreSection>()
  readonly showTabs = input(false)
  readonly marketplaceEnabled = input(false)
  readonly tabs = computed(() => {
    if (!this.showTabs()) return []
    return this.marketplaceEnabled()
      ? [
          exploreLinks.experts,
          exploreLinks.applications,
          exploreLinks.connectors,
          exploreLinks.skills,
          exploreLinks.templates,
          exploreLinks.all
        ]
      : [exploreLinks.skills, exploreLinks.connectors]
  })
  readonly title = computed(() =>
    this.section() === 'all' ? 'XP.Explore.Directory.Title' : exploreLinks[this.section()].label
  )
}
