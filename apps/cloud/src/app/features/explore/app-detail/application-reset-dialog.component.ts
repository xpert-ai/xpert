import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { HttpErrorResponse } from '@angular/common/http'
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import {
  XpDialogFrameImports,
  ZardButtonComponent,
  ZardCheckboxComponent,
  ZardIconComponent,
  ZardInputDirective
} from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import {
  PluginApplicationService,
  type ManagementTarget,
  type ResetImpact,
  type ResetOutcome
} from '@cloud/app/@core/services/plugin-application.service'

export type ResetDialogData = {
  target: ManagementTarget
  discard: boolean
  canUpdate: boolean
  name: string
  organization: string
  scopeLabel: string
  key: string
}
export type ResetResult = ResetOutcome | 'refresh' | 'upgrade'

@Component({
  selector: 'xp-application-reset-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    TranslateModule,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    ZardCheckboxComponent,
    ZardIconComponent,
    ZardInputDirective
  ],
  templateUrl: './application-reset-dialog.component.html'
})
export class ApplicationResetDialogComponent {
  readonly data = inject<ResetDialogData>(DIALOG_DATA)
  private readonly dialog = inject<DialogRef<ResetResult>>(DialogRef)
  private readonly scope = inject(ApplicationScopeService)
  private readonly api = inject(PluginApplicationService)
  private readonly destroy = inject(DestroyRef)
  readonly action = this.data.discard ? 'XP.Explore.Lifecycle.Discard' : 'XP.Explore.Lifecycle.Reset'
  readonly impact = signal<ResetImpact | null>(null)
  readonly confirmation = signal('')
  readonly acknowledgeArchive = signal(false)
  readonly saving = signal(false)
  readonly error = signal<string | null>(null)
  readonly canConfirm = computed(
    () =>
      this.scope.key() === this.data.key &&
      !this.error() &&
      !this.saving() &&
      (this.data.discard || !!this.impact()?.version) &&
      (!this.impact()?.business.retained || this.acknowledgeArchive()) &&
      !!this.data.name &&
      this.confirmation() === this.data.name
  )

  constructor() {
    effect(() => {
      if (this.scope.key() !== this.data.key) this.dialog.close()
    })
    if (!this.data.discard) void this.preview()
  }

  private async preview() {
    if (this.scope.key() !== this.data.key) return
    try {
      const result = await firstValueFrom(this.api.previewReset(this.data.target))
      if (!this.destroy.destroyed && this.scope.key() === this.data.key) this.impact.set(result)
    } catch (error) {
      this.error.set(this.failure(error, false))
    }
  }

  private failure(error: unknown, submitted: boolean) {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 403) return 'XP.Explore.Lifecycle.Denied'
      if ([400, 404, 409].includes(error.status)) return 'XP.Explore.Lifecycle.Changed'
    }
    return submitted ? 'XP.Explore.Lifecycle.Unknown' : 'XP.Explore.Lifecycle.PreviewFailed'
  }

  close() {
    if (!this.saving()) this.dialog.close(this.error() ? 'refresh' : undefined)
  }

  goToUpdate() {
    if (this.data.canUpdate && !this.saving() && this.scope.key() === this.data.key) this.dialog.close('upgrade')
  }

  async confirm() {
    const version = this.impact()?.version
    if (!this.canConfirm()) return
    this.saving.set(true)
    try {
      if (this.data.discard) {
        await firstValueFrom(this.api.discardConfiguration(this.data.target))
        if (!this.destroy.destroyed) this.dialog.close('refresh')
        return
      }
      const { outcome } = await firstValueFrom(
        this.api.resetApplication(this.data.target, version, this.acknowledgeArchive())
      )
      if (!this.destroy.destroyed && this.scope.key() === this.data.key) this.dialog.close(outcome)
    } catch (error) {
      this.confirmation.set('')
      this.error.set(this.failure(error, true))
      this.saving.set(false)
    }
  }
}
