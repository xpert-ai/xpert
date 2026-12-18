import { DatePipe, NgTemplateOutlet } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent, ZardCardImports, ZardIconComponent } from '@xpert-ai/headless-ui'
import { EmojiAvatarComponent } from '@cloud/app/@shared/avatar'
import type { ExpertRow } from '../directory/resources'

const pickCount = 3

@Component({
  selector: 'xp-expert-directory',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    NgTemplateOutlet,
    TranslateModule,
    EmojiAvatarComponent,
    ZardButtonComponent,
    ZardIconComponent,
    ...ZardCardImports
  ],
  templateUrl: './expert-directory.component.html',
  host: { class: 'block min-w-0 pt-3 @4xl/explore:pt-6' }
})
export class ExpertDirectoryComponent {
  readonly rows = input.required<ExpertRow[]>()
  readonly total = input.required<number | null>()
  readonly recommend = input(false)
  readonly filtered = input(false)
  readonly updated = input(false)
  readonly loading = input(false)

  // Keep the server's rank. Promote complete profiles and its top pick, excluding pending requests.
  private readonly candidates = computed(() =>
    this.recommend() && this.rows().length > pickCount
      ? this.rows().filter((row) => !row.disabled && (row.featured || row.description))
      : []
  )
  private readonly offset = linkedSignal({ source: this.candidates, computation: () => 0 })
  readonly canRotate = computed(() => this.candidates().length > pickCount)
  readonly picks = computed(() => {
    const candidates = this.candidates()
    if (candidates.length < pickCount) return []
    const offset = this.offset()
    return candidates.slice(0, pickCount).map((_, i) => candidates[(offset + i) % candidates.length])
  })
  readonly remaining = computed(() => {
    const picked = new Set(this.picks().map((row) => row.key))
    return this.rows().filter((row) => !picked.has(row.key))
  })
  readonly count = computed(() => Math.max(0, (this.total() ?? this.rows().length) - this.picks().length))

  next() {
    if (this.canRotate()) this.offset.update((start) => (start + pickCount) % this.candidates().length)
  }
}
