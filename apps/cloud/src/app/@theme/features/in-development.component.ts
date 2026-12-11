import { Component, input } from '@angular/core'
import { ZardIconComponent, XpSpinComponent } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'

@Component({
  standalone: true,
  imports: [ZardIconComponent, TranslateModule, XpSpinComponent],
  selector: 'xp-in-development',
  template: `<div class="w-full max-w-sm mx-auto shadow-2xl rounded-2xl overflow-hidden mb-10 bg-components-card-bg">
    <div class="flex items-center justify-start p-4 bg-yellow-100 border-b border-yellow-400 dark:bg-yellow-800">
      <z-icon zType="huge-idea" class="inline-flex size-[1em] text-lg text-yellow-500" aria-hidden="true" />
      <span class="ml-2 text-yellow-700 font-semibold dark:text-yellow-300">{{ feature() }}</span>
    </div>
    <div class="p-4 flex justify-start items-center gap-2">
      <xp-spin small></xp-spin>
      <p class="text-text-secondary text-sm">
        {{ 'XP.Xpert.InDevelopment' | translate: { Default: 'This feature is in development' } }}...
      </p>
    </div>
  </div>`,
  styles: [``]
})
export class InDevelopmentComponent {
  readonly feature = input<string>()
}
