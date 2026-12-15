import { NgClass } from '@angular/common'
import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { EmojiAvatarComponent, IconComponent } from '@cloud/app/@shared/avatar'
import { ZardButtonComponent, ZardIconComponent } from '@xpert-ai/headless-ui'
import type { ResourceRow } from './resources'

@Component({
  standalone: true,
  selector: 'xp-explore-resource-list',
  imports: [NgClass, TranslateModule, IconComponent, EmojiAvatarComponent, ZardButtonComponent, ZardIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="divide-y divide-border border-b border-border">
      @for (row of rows(); track row.key) {
        <li
          class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-1 py-4 transition-colors hover:bg-muted/40 @xl/explore:grid-cols-[32%_minmax(0,1fr)_20%] @xl/explore:px-2 @4xl/explore:gap-x-5"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg text-xl font-semibold"
              [ngClass]="iconStyle[row.kind]"
              aria-hidden="true"
            >
              @if (row.avatar && (row.avatar.url || row.avatar.emoji)) {
                <emoji-avatar [avatar]="row.avatar" [alt]="row.title" [fallbackLabel]="row.title" />
              } @else if (row.icon) {
                <xp-icon [icon]="row.icon" [size]="22" />
              } @else if (row.fallback) {
                <z-icon [zType]="row.fallback" class="size-6" [zStrokeWidth]="1.65" />
              } @else {
                {{ row.title.slice(0, 1).toUpperCase() }}
              }
            </span>
            <div class="min-w-0">
              <div class="truncate text-base font-semibold" [title]="row.title">
                @if (row.details) {
                  <button
                    type="button"
                    class="block max-w-full cursor-pointer truncate rounded-sm text-left hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    (click)="row.details()"
                  >
                    {{ row.title }}
                  </button>
                } @else {
                  {{ row.title }}
                }
              </div>
              <div class="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                @if (row.status; as status) {
                  <span class="inline-flex min-w-0 items-center gap-1.5">
                    <span class="size-1.5 shrink-0 rounded-full" [ngClass]="status.dotClass" aria-hidden="true"></span>
                    <span class="truncate">{{ status.label | translate }}</span>
                  </span>
                } @else {
                  <span class="truncate" [title]="row.subtitle || ''">{{
                    row.subtitle || ('XP.Explore.Directory.Kinds.' + row.kind | translate)
                  }}</span>
                }
                @if (row.featured) {
                  <span class="shrink-0 font-medium text-accent-foreground">{{
                    'XP.Explore.AgentSquare.FeaturedAgent' | translate
                  }}</span>
                }
              </div>
            </div>
          </div>
          <div
            class="col-span-full row-start-2 line-clamp-2 min-w-0 break-words text-sm leading-relaxed text-foreground/75 @xl/explore:col-auto @xl/explore:row-auto"
            [title]="row.description"
          >
            {{ row.description }}
          </div>
          <button
            z-button
            zType="link"
            type="button"
            [zDisabled]="row.disabled ?? false"
            class="h-auto min-h-9 max-w-32 cursor-pointer justify-self-end gap-1 whitespace-normal px-0 py-1 text-right text-accent-foreground @xl/explore:max-w-full pointer-coarse:min-h-11"
            [attr.aria-label]="(row.action | translate) + ' · ' + row.title"
            (click)="row.run()"
          >
            {{ row.action | translate }}
            @if (!row.disabled) {
              <z-icon zType="huge-chevron-right" zSize="lg" [zStrokeWidth]="2" />
            }
          </button>
        </li>
      }
    </ul>
  `
})
export class ExploreResourceListComponent {
  readonly rows = input.required<readonly ResourceRow[]>()
  readonly iconStyle = {
    experts: 'bg-foreground/85 text-background',
    applications: 'bg-accent text-accent-foreground',
    templates: 'bg-chart-2/10 text-chart-2',
    skills: 'bg-warning/10 text-warning',
    connectors: 'bg-muted text-foreground'
  } satisfies Record<ResourceRow['kind'], string>
}
