import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { AiModelTypeEnum } from '@xpert-ai/contracts'
import { ZardIconComponent } from '@xpert-ai/headless-ui'

const modelTypeIcons: Record<AiModelTypeEnum, string> = {
  [AiModelTypeEnum.REALTIME]: 'huge-audio-lines',
  [AiModelTypeEnum.LLM]: 'huge-message',
  [AiModelTypeEnum.TEXT_EMBEDDING]: 'huge-binary',
  [AiModelTypeEnum.RERANK]: 'huge-list-ordered',
  [AiModelTypeEnum.SPEECH2TEXT]: 'huge-mic',
  [AiModelTypeEnum.MODERATION]: 'huge-shield-check',
  [AiModelTypeEnum.TTS]: 'huge-volume',
  [AiModelTypeEnum.IMAGE]: 'huge-image',
  [AiModelTypeEnum.TEXT2IMG]: 'huge-image',
  [AiModelTypeEnum.VIDEO]: 'huge-video'
}

@Component({
  standalone: true,
  selector: 'xp-model-type-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ZardIconComponent],
  host: { class: 'inline-flex shrink-0', 'aria-hidden': 'true' },
  template: `<z-icon [zType]="icon()" class="size-4" />`
})
export class ModelTypeIconComponent {
  readonly type = input.required<AiModelTypeEnum | '__all__'>()
  readonly icon = computed(() => {
    const type = this.type()
    return type === '__all__' ? 'huge-apps' : (modelTypeIcons[type] ?? 'huge-sparkles')
  })
}
