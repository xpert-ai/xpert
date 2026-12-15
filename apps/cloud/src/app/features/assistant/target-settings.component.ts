import { Component, inject } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute } from '@angular/router'
import { catchError, map, of, startWith, switchMap } from 'rxjs'
import { AGENT_WORKBENCH_SLOT } from '@xpert-ai/contracts'
import { TranslateModule } from '@ngx-translate/core'
import { ViewExtensionApiService } from '../../@core/services/view-extension-api.service'
import { ViewRendererComponent } from '../../@shared/view-extension/view-renderer.component'

/** Open the selected assistant's own Settings view on the orchestration tab, including unpublished drafts. */
@Component({
  standalone: true,
  imports: [ViewRendererComponent, TranslateModule],
  host: { class: 'block h-full min-h-0 w-full overflow-hidden' },
  template: ` @if (state(); as current) {
    @if (current.view; as manifest) {
      <xp-view-renderer
        class="block h-full min-h-0"
        hostType="agent"
        [hostId]="current.id"
        [manifest]="manifest"
        [initialQuery]="query"
        [fillAvailableHeight]="true"
      />
    } @else {
      <p class="p-6" role="alert">{{ 'XP.ViewExtension.NotFound' | translate: { Default: 'View not found' } }}</p>
    }
  }`
})
export class TargetSettingsComponent {
  readonly query = { parameters: { section: 'orchestration' } }
  private readonly views = inject(ViewExtensionApiService)
  readonly state = toSignal(
    inject(ActivatedRoute).paramMap.pipe(
      switchMap((params) => {
        const id = params.get('id')!
        return this.views.getSlotViews('agent', id, AGENT_WORKBENCH_SLOT, { isDraft: true }).pipe(
          map((views) => ({
            id,
            view: views.find((v) => v.key === 'platform.assistant-settings__settings' && v.visible !== false)
          })),
          catchError(() => of({ id, view: null })),
          startWith(null)
        )
      })
    )
  )
}
