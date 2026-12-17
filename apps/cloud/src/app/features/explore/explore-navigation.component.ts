import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { exploreLinks, type ExploreSection } from './explore-navigation'

@Component({
  selector: 'xp-explore-navigation',
  standalone: true,
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block @container/explore min-h-0 min-w-0 flex-1 overflow-auto bg-background text-foreground'
  },
  template: `
    <main class="mx-auto w-full max-w-screen-2xl px-4 pb-8 @xl/explore:px-6 @4xl/explore:px-9">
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
      <div class="relative">
        <ng-content />
      </div>
    </main>
  `
})
export class ExploreNavigationComponent {
  readonly section = input.required<ExploreSection>()
  readonly title = computed(() =>
    this.section() === 'all' ? 'XP.Explore.Directory.Title' : exploreLinks[this.section()].label
  )
}
