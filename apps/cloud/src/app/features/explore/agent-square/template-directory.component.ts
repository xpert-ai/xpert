import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent, ZardCardImports, ZardIconComponent } from '@xpert-ai/headless-ui'
import { EmojiAvatarComponent } from '@cloud/app/@shared/avatar'
import type { TemplateRow } from '../directory/resources'

@Component({
  selector: 'xp-template-directory',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule, EmojiAvatarComponent, ZardButtonComponent, ZardIconComponent, ...ZardCardImports],
  host: { class: 'block min-w-0' },
  template: `
    <ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-4 @5xl/explore:gap-5">
      @for (row of rows(); track row.key) {
        <li class="min-w-0">
          <z-card
            class="relative h-full min-w-0 gap-3 rounded-2xl border-border bg-card p-4 pb-2 shadow-none transition-colors focus-within:border-ring hover:border-foreground/25 @4xl/explore:p-5 @4xl/explore:pb-3"
          >
            <div class="flex min-w-0 items-center gap-3">
              <span
                class="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted/60"
                aria-hidden="true"
              >
                <emoji-avatar large [avatar]="row.avatar" [alt]="row.title" [fallbackLabel]="row.title" />
              </span>
              <div class="min-w-0">
                <h2 class="text-base leading-snug font-normal text-foreground">
                  <button
                    type="button"
                    class="block max-w-full cursor-pointer text-left after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
                    [title]="row.title"
                    [attr.aria-label]="('XP.Explore.Directory.Details' | translate) + ' · ' + row.title"
                    (click)="row.details()"
                  >
                    <span class="line-clamp-2 text-balance break-words">{{ row.title }}</span>
                  </button>
                </h2>
                @if (row.subtitle && row.subtitle.trim() !== row.title.trim()) {
                  <p class="mt-1 truncate text-xs text-muted-foreground" [title]="row.subtitle">{{ row.subtitle }}</p>
                }
              </div>
            </div>
            @if (row.description) {
              <p
                class="line-clamp-2 text-sm leading-relaxed text-pretty break-words text-text-secondary"
                [title]="row.description"
              >
                {{ row.description }}
              </p>
            }
            <div class="mt-auto flex min-w-0 items-center justify-between gap-2">
              @if (row.category) {
                <span class="truncate rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
                  {{ 'XP.Xpert.Categories.' + row.category | translate: { Default: row.category } }}
                </span>
              }
              <button
                z-button
                zType="ghost"
                type="button"
                class="relative -mr-2 ml-auto h-auto min-h-9 max-w-full cursor-pointer gap-1 whitespace-normal px-2 py-1 text-sm font-normal text-foreground pointer-coarse:min-h-11"
                [attr.aria-label]="(row.action | translate) + ' · ' + row.title"
                (click)="row.run()"
              >
                <z-icon zType="huge-add" zSize="sm" />
                {{ row.action | translate }}
              </button>
            </div>
          </z-card>
        </li>
      }
    </ul>
  `
})
export class TemplateDirectoryComponent {
  readonly rows = input.required<readonly TemplateRow[]>()
}
