import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ModelFeature } from '@xpert-ai/contracts'
import { ZardButtonComponent, ZardIconComponent } from '@xpert-ai/headless-ui'

const featureIcons: Record<ModelFeature, string> = {
  [ModelFeature.TOOL_CALL]: 'huge-tools',
  [ModelFeature.MULTI_TOOL_CALL]: 'huge-layers',
  [ModelFeature.AGENT_THOUGHT]: 'huge-brain',
  [ModelFeature.VISION]: 'huge-eye',
  [ModelFeature.STREAM_TOOL_CALL]: 'huge-radio',
  [ModelFeature.VIDEO]: 'huge-video',
  [ModelFeature.STRUCTURED_OUTPUT]: 'huge-variable'
}

@Component({
  standalone: true,
  selector: 'xp-model-capability-tag',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule, ZardButtonComponent, ZardIconComponent],
  host: { class: 'inline-flex shrink-0' },
  template: `
    @let label = 'XP.ModelSettings.Feature.' + feature() | translate: { Default: feature() };
    <button
      z-button
      zType="outline"
      type="button"
      [attr.aria-label]="label"
      class="group/capability h-7 gap-0 rounded-md px-1.5 py-0 text-xs font-normal text-muted-foreground shadow-none transition-colors duration-200 focus:text-foreground motion-reduce:transition-none pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]"
    >
      <z-icon [zType]="icon()" class="size-3.5" aria-hidden="true" />
      <span
        aria-hidden="true"
        class="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity] duration-200 ease-out group-hover/capability:grid-cols-[1fr] group-hover/capability:opacity-100 group-focus/capability:grid-cols-[1fr] group-focus/capability:opacity-100 motion-reduce:transition-none"
      >
        <span class="overflow-hidden"
          ><span class="pl-1.5">{{ label }}</span></span
        >
      </span>
    </button>
  `
})
export class ModelCapabilityTagComponent {
  readonly feature = input.required<ModelFeature>()
  readonly icon = computed(() => featureIcons[this.feature()] ?? 'huge-sparkles')
}
