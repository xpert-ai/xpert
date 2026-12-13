import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { IAiProviderEntity } from '@xpert-ai/contracts'
import {
  ZardIconComponent,
  XpI18nPipe,
  ZardBadgeComponent,
  ZardButtonComponent,
  ZardTableImports
} from '@xpert-ai/headless-ui'
import { AvailableModelRowComponent } from '../../account/available-model-row.component'
import { ReadOnlyProviderConnection } from './plan-connections'

@Component({
  standalone: true,
  selector: 'xp-read-only-provider',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    TranslateModule,
    XpI18nPipe,
    ZardBadgeComponent,
    ZardButtonComponent,
    AvailableModelRowComponent,
    ...ZardTableImports
  ],
  template: `
    <header class="flex flex-wrap items-start justify-between gap-4 p-5">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-3">
          @if (schema()?.icon_small; as icon) {
            <img [src]="icon | i18n" alt="" class="size-8 object-contain" />
          }
          <h3 class="text-lg font-semibold">
            {{ (schema()?.label || connection().models[0]?.providerLabel | i18n) || connection().provider }}
          </h3>
          <ng-content select="[provider-version]" />
        </div>
        <div class="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
          @for (type of modelTypes(); track type) {
            <z-badge zType="outline">{{ 'XP.ModelAccess.ModelTypeValue.' + type | translate }}</z-badge>
          }
        </div>
      </div>
      <ng-content select="[connection-controls]" />
    </header>
    <div class="flex flex-wrap items-center gap-3 border-t border-border px-4 py-2">
      <button z-button zType="ghost" (click)="expanded.set(!expanded())" [attr.aria-expanded]="expanded()">
        <z-icon
          [zType]="expanded() ? 'huge-chevron-up' : 'huge-chevron-down'"
          class="inline-flex size-[1em] text-[length:inherit]"
          aria-hidden="true"
        />
        {{ 'XP.Copilot.Management.ShowModels' | translate }}
        <span class="text-muted-foreground">{{
          'XP.Copilot.PlanConnections.ModelCount'
            | translate: { total: connection().models.length, available: connection().availableCount }
        }}</span>
      </button>
      @if (hasPlanModels()) {
        <span class="text-xs text-muted-foreground">{{ 'XP.Copilot.PlanConnections.ReadOnlyHint' | translate }}</span>
      }
    </div>
    @if (expanded()) {
      <div class="overflow-x-auto border-t border-border">
        <table z-table class="w-full text-sm">
          <thead z-table-header>
            <tr z-table-row>
              @for (heading of headings; track heading) {
                <th z-table-head>{{ heading | translate }}</th>
              }
            </tr>
          </thead>
          <tbody z-table-body>
            @for (model of models(); track model.key) {
              <tr xpAvailableModelRow [item]="model"></tr>
            } @empty {
              <tr z-table-row>
                <td z-table-cell colspan="6" class="py-6 text-center text-muted-foreground">
                  {{ 'XP.Copilot.Management.NoProviders' | translate }}
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `
})
export class ReadOnlyProviderComponent {
  readonly connection = input.required<ReadOnlyProviderConnection>()
  readonly schema = input<IAiProviderEntity>()
  readonly search = input('')
  readonly expanded = linkedSignal({
    source: () => ({ id: this.connection().id, search: this.search() }),
    computation: ({ search }) => Boolean(search.trim())
  })
  readonly hasPlanModels = computed(() => this.connection().models.some((model) => model.planIncluded))
  readonly modelTypes = computed(() => [...new Set(this.connection().models.map((model) => model.modelType))])
  readonly models = computed(() => {
    const query = this.search().trim().toLowerCase()
    const rows = this.connection().models
    const matched = rows.filter((model) =>
      [model.model, model.modelLabel?.en_US, model.modelLabel?.zh_Hans].some((value) =>
        value?.toLowerCase().includes(query)
      )
    )
    return matched.length ? matched : rows
  })
  readonly headings = [
    'XP.ModelSettings.Type',
    'XP.Copilot.Model',
    'XP.ModelSettings.Capabilities',
    'XP.ModelSettings.ContextSize',
    'XP.Copilot.PlanConnections.Source',
    'XP.ModelSettings.PropertiesAndParameters'
  ]
}
