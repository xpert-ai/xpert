import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, effect, input, model } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent, ZardSearchInputComponent, ZardButtonComponent } from '@xpert-ai/headless-ui'
import { IconDefinition, TAvatar } from '../../../../@core'
import { EmojiAvatarComponent } from 'apps/cloud/src/app/@shared/avatar/emoji-avatar/avatar.component'
import { IconComponent } from 'apps/cloud/src/app/@shared/avatar/icon/icon.component'
import {
  filterBlankTemplates,
  getBlankTemplateCategories,
  normalizeBlankTemplateCategory
} from './blank-template-selection.util'

export type BlankTemplateChoice = {
  id: string
  name: string
  title?: string | null
  description?: string | null
  category?: string | null
  avatar?: TAvatar | null
  icon?: IconDefinition | null
}

@Component({
  selector: 'xpert-blank-template-selection',
  standalone: true,
  imports: [
    ZardIconComponent,
    CommonModule,
    FormsModule,
    TranslateModule,
    EmojiAvatarComponent,
    IconComponent,
    ZardSearchInputComponent,
    ZardButtonComponent
  ],
  template: `
    <div class="space-y-3">
      <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        @if (showCategoryFilters() && categories().length) {
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="rounded-lg border px-3 py-1.5 text-sm transition-colors"
              [class.border-primary-500]="activeCategory() === 'all'"
              [class.bg-background-default]="activeCategory() === 'all'"
              [class.text-text-primary]="activeCategory() === 'all'"
              [class.border-components-panel-border]="activeCategory() !== 'all'"
              [class.text-text-secondary]="activeCategory() !== 'all'"
              (click)="selectedCategory.set('all')"
            >
              {{ 'XP.KEY_WORDS.All' | translate: { Default: 'All' } }}
            </button>

            @for (item of categories(); track item) {
              <button
                type="button"
                class="rounded-lg border px-3 py-1.5 text-sm transition-colors"
                [class.border-primary-500]="activeCategory() === item"
                [class.bg-background-default]="activeCategory() === item"
                [class.text-text-primary]="activeCategory() === item"
                [class.border-components-panel-border]="activeCategory() !== item"
                [class.text-text-secondary]="activeCategory() !== item"
                (click)="selectedCategory.set(item)"
              >
                {{ item }}
              </button>
            }
          </div>
        }

        <z-search-input
          class="w-full lg:max-w-64"
          [placeholder]="'XP.KEY_WORDS.Search' | translate: { Default: 'Search templates' }"
          [clearLabel]="'XP.ACTIONS.Clear' | translate: { Default: 'Clear search' }"
          [(ngModel)]="search"
        />
      </div>

      @if (error()) {
        <div
          class="rounded-xl border border-components-panel-border bg-background-default px-4 py-3 text-sm text-text-destructive"
        >
          {{ error() }}
        </div>
      } @else if (loading()) {
        <div
          class="rounded-xl border border-dashed border-components-panel-border px-4 py-6 text-sm text-text-secondary"
        >
          {{ 'XP.Xpert.LoadingTemplates' | translate: { Default: 'Loading templates...' } }}
        </div>
      } @else if (!filteredTemplates().length) {
        <div
          class="rounded-xl border border-dashed border-components-panel-border px-4 py-6 text-sm text-text-secondary"
        >
          {{ emptyKey() | translate: { Default: emptyDefault() } }}
        </div>
      } @else {
        <div class="grid gap-3 lg:grid-cols-2">
          @for (template of visibleTemplates(); track template.id) {
            <button
              type="button"
              class="group rounded-xl border bg-components-card-bg p-4 text-left transition-all"
              [class.border-primary-500]="selectedId() === template.id"
              [class.shadow-sm]="selectedId() !== template.id"
              [class.border-components-panel-border]="selectedId() !== template.id"
              [class.bg-background-default]="selectedId() === template.id"
              (click)="selectedId.set(template.id)"
            >
              <div class="flex items-start gap-3">
                <div
                  class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-components-panel-border bg-background-default-subtle"
                >
                  @if (template.avatar) {
                    <emoji-avatar [avatar]="template.avatar" class="block h-full w-full overflow-hidden rounded-xl" />
                  } @else if (template.icon) {
                    <xp-icon [icon]="template.icon" [size]="28" />
                  } @else {
                    <z-icon
                      zType="huge-apps"
                      class="inline-flex size-[1em] text-lg text-text-secondary"
                      aria-hidden="true"
                    />
                  }
                </div>

                <div class="min-w-0 flex-1">
                  <div class="truncate text-base font-semibold text-text-primary">
                    {{ template.title || template.name }}
                  </div>
                  <div class="mt-1 text-xs uppercase tracking-[0.18em] text-text-tertiary">
                    {{ template.category || ('XP.Xpert.Template' | translate: { Default: 'Template' }) }}
                  </div>
                </div>

                @if (selectedId() === template.id) {
                  <div class="rounded-full border border-primary-500 px-2 py-0.5 text-xs font-medium text-primary-500">
                    {{ 'XP.KEY_WORDS.Selected' | translate: { Default: 'Selected' } }}
                  </div>
                }
              </div>

              <div class="mt-3 line-clamp-3 text-sm leading-6 text-text-secondary">
                {{
                  template.description ||
                    ('XP.Xpert.NoTemplateDescription' | translate: { Default: 'No description yet.' })
                }}
              </div>
            </button>
          }
        </div>
        @if (visibleTemplates().length < filteredTemplates().length) {
          <button z-button zType="outline" type="button" (click)="visibleCount.set(visibleCount() + 24)">
            {{ 'XP.Knowledgebase.Wiki.Organization.LoadMore' | translate: { Default: 'Load more' } }}
            ({{ visibleTemplates().length }} / {{ filteredTemplates().length }})
          </button>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class BlankTemplateSelectionComponent {
  readonly visibleCount = model(24)
  readonly visibleTemplates = computed(() => this.filteredTemplates().slice(0, this.visibleCount()))
  readonly templates = input<BlankTemplateChoice[]>([])
  readonly fixedCategory = input<string | null>(null, { alias: 'category' })
  readonly loading = input(false)
  readonly error = input<string | null>(null)
  readonly emptyKey = input('XP.Xpert.NoTemplatesFound')
  readonly emptyDefault = input('No templates found')
  readonly selectedId = model<string | null>(null)
  readonly selectedCategory = model('all')
  readonly search = model('')
  readonly showCategoryFilters = computed(() => !normalizeBlankTemplateCategory(this.fixedCategory()))
  readonly activeCategory = computed(
    () => normalizeBlankTemplateCategory(this.fixedCategory()) ?? this.selectedCategory()
  )
  readonly categories = computed(() => getBlankTemplateCategories(this.templates()))

  constructor() {
    effect(() => {
      this.filteredTemplates()
      this.visibleCount.set(24)
    })
    effect(() => {
      if (!this.showCategoryFilters()) {
        return
      }

      const selectedCategory = this.selectedCategory()
      if (selectedCategory === 'all') {
        return
      }

      if (!this.categories().includes(selectedCategory)) {
        this.selectedCategory.set('all')
      }
    })
  }

  readonly filteredTemplates = computed(() => {
    return filterBlankTemplates(this.templates(), {
      category: this.activeCategory(),
      search: this.search()
    })
  })
}
