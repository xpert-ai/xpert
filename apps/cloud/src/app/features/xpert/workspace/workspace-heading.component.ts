import { ChangeDetectionStrategy, Component, input } from '@angular/core'

@Component({
  selector: 'xp-workspace-heading',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <h1 class="min-w-0 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">{{ title() }}</h1>
      <div class="flex max-w-full flex-wrap items-center gap-2 empty:hidden"><ng-content /></div>
    </header>
    @if (description()) {
      <p class="mt-1.5 max-w-prose text-sm leading-relaxed text-muted-foreground">{{ description() }}</p>
    }
  `,
  host: { class: 'mb-5 block shrink-0' }
})
export class WorkspaceHeadingComponent {
  readonly title = input.required<string>()
  readonly description = input<string>()
}
