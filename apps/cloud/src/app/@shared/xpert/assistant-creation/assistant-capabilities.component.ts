import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { ZardSwitchComponent } from '@xpert-ai/headless-ui'
import { AiModelTypeEnum, type ICopilotModel, type XpertTemplateSetup } from '@xpert-ai/contracts'
import { CopilotModelSelectComponent } from '../../copilot/copilot-model-select/select.component'

/** Shared selection UI; each host owns preflight, persistence and runtime availability. */
@Component({
  selector: 'xp-assistant-capabilities',
  standalone: true,
  imports: [FormsModule, TranslateModule, ZardSwitchComponent, CopilotModelSelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      @for (group of groups(); track group.title) {
        <section [attr.aria-label]="group.title | translate" class="space-y-2">
          <h3 class="text-sm font-semibold text-text-primary">
            @if (group.collapsible) {
              <button
                type="button"
                class="flex min-h-9 w-full items-center gap-2 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                [attr.aria-expanded]="unavailableExpanded()"
                (click)="unavailableExpanded.set(!unavailableExpanded())"
              >
                {{ group.title | translate }}
                <span class="font-normal text-text-tertiary">{{ group.options.length }}</span>
                <svg
                  class="ml-auto size-4 text-text-tertiary transition-transform"
                  [class.rotate-180]="unavailableExpanded()"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
            } @else {
              <span class="flex items-center gap-2">
                {{ group.title | translate }}
                <span class="font-normal text-text-tertiary">{{ group.options.length }}</span>
              </span>
            }
          </h3>
          <div class="divide-y divide-components-panel-border" [hidden]="group.collapsible && !unavailableExpanded()">
            @for (option of group.options; track option.key) {
              <div class="flex items-start justify-between gap-4 py-4">
                <span class="min-w-0">
                  <span class="block font-medium text-text-primary">{{ option.label }}</span>
                  @if (option.enabled) {
                    <span class="text-xs text-text-secondary">{{
                      'XP.AssistantCreate.AlreadyEnabled' | translate
                    }}</span>
                  }
                  <span class="mt-1 block text-sm leading-6 text-text-secondary">{{ option.description }}</span>
                  @if (unavailable()[option.key] || option.reason) {
                    <span class="mt-1 block text-sm text-text-tertiary">{{
                      unavailable()[option.key] || option.reason
                    }}</span>
                  }
                </span>
                <z-switch
                  [checked]="!!option.enabled || selected().includes(option.key)"
                  [disabled]="
                    disabled() || !!option.enabled || option.available === false || !!unavailable()[option.key]
                  "
                  [attr.aria-label]="option.label"
                  (change)="toggle(option.key, $event.checked)"
                  ><span class="sr-only">{{ option.label }}</span></z-switch
                >
              </div>
            }
          </div>
        </section>
      }
      <div class="space-y-2">
        <div class="font-medium">{{ 'XP.AssistantCreate.Model' | translate }}</div>
        <copilot-model-select
          class="block w-full"
          hiddenLabel
          [label]="'XP.AssistantCreate.Model' | translate"
          [modelType]="modelType"
          [allowedModels]="allowedModels()"
          [required]="true"
          [clearable]="false"
          [showParameters]="false"
          [showManagementLink]="false"
          [confirmChanges]="false"
          [readonly]="disabled()"
          [ngModel]="selectedModel()"
          [ngModelOptions]="{ standalone: true }"
          (ngModelChange)="selectModel($event)"
        />
        @if (setup() && !setup().models.length) {
          <p role="status" class="text-sm text-text-secondary">{{ 'XP.AssistantCreate.NoModel' | translate }}</p>
        }
      </div>
      @if (setup()?.reason) {
        <p role="status" class="text-sm text-text-secondary">{{ setup().reason }}</p>
      }
    </div>
  `
})
export class AssistantCapabilitiesComponent {
  readonly setup = input<XpertTemplateSetup | null>(null)
  readonly disabled = input(false)
  readonly unavailable = input<{ [key: string]: string }>({})
  readonly selected = model<string[]>([])
  readonly modelId = model('')
  readonly modelType = AiModelTypeEnum.LLM
  readonly unavailableExpanded = signal(false)
  readonly allowedModels = computed(() => this.setup()?.models.map((item) => item.copilotModel) ?? [])
  readonly selectedModel = computed(
    () => this.setup()?.models.find((item) => item.id === this.modelId())?.copilotModel ?? null
  )
  readonly groups = computed(() => {
    const options = this.setup()?.optionalCapabilities ?? []
    const unavailable = (option: (typeof options)[number]) =>
      option.available === false || !!this.unavailable()[option.key]
    return [
      {
        title: 'XP.AssistantCreate.AlreadyEnabled',
        collapsible: false,
        options: options.filter((option) => option.enabled)
      },
      {
        title: 'XP.AssistantCreate.OptionalCapabilities',
        collapsible: false,
        options: options.filter((option) => !option.enabled && !unavailable(option))
      },
      {
        title: 'XP.AssistantCreate.UnavailableOnClient',
        collapsible: true,
        options: options.filter((option) => !option.enabled && unavailable(option))
      }
    ].filter((group) => group.options.length)
  })
  toggle(key: string, checked: boolean) {
    if (
      this.disabled() ||
      this.unavailable()[key] ||
      !this.setup()?.optionalCapabilities.some((item) => item.key === key && !item.enabled && item.available !== false)
    )
      return
    this.selected.update((items) => (checked ? [...new Set([...items, key])] : items.filter((item) => item !== key)))
  }
  selectModel(value: ICopilotModel | null) {
    if (this.disabled() || !value) return
    // Preserve the setup's opaque key and distinguish equal model names on different connections.
    const option = this.setup()?.models.find(
      (item) =>
        item.copilotModel.copilotId === value.copilotId &&
        item.copilotModel.model === value.model &&
        item.copilotModel.modelType === value.modelType
    )
    if (option) this.modelId.set(option.id)
  }
}
