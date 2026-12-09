import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { DefaultModelRole, ICopilot } from '@xpert-ai/contracts'
import { XpDialogActionGroupDirective, ZardButtonComponent } from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { CopilotServerService, getErrorMessage } from '@cloud/app/@core'
import { CopilotConfigFormComponent } from '@cloud/app/@shared/copilot/copilot-config-form/form.component'

/** Uses the same governed model setup and credential forms as organization settings. */
@Component({
  standalone: true,
  selector: 'xp-app-model-setup',
  imports: [TranslateModule, XpDialogActionGroupDirective, ZardButtonComponent, CopilotConfigFormComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="space-y-3 border-t border-border pt-4">
      <h3 class="font-semibold">{{ 'XP.Explore.Application.Setup.ModelTitle' | translate }}</h3>
      <p class="text-muted-foreground">{{ 'XP.Explore.Application.Setup.ModelHint' | translate }}</p>
      @if (copilot(); as connection) {
        <xp-copilot-config-form #form [copilot]="connection" (saved)="refresh()" />
        <div xpDialogActionGroup="inline">
          <button
            z-button
            type="button"
            [zDisabled]="busy() || !form.canSubmit() || !form.hasSelectedModel()"
            (click)="form.submit()"
          >
            {{ 'XP.Explore.Application.Setup.SaveModel' | translate }}
          </button>
        </div>
      } @else {
        <div xpDialogActionGroup="inline">
          <button z-button zType="outline" type="button" [zDisabled]="busy()" [zLoading]="busy()" (click)="prepare()">
            {{ 'XP.Explore.Application.Setup.ConfigureModel' | translate }}
          </button>
        </div>
      }
      @if (error()) {
        <p role="alert" class="text-destructive">{{ error() }}</p>
      }
    </section>
  `
})
export class AppModelSetupComponent {
  readonly #models = inject(CopilotServerService)
  readonly changed = output<void>()
  readonly copilot = signal<ICopilot | null>(null)
  readonly busy = signal(false)
  readonly error = signal<string | null>(null)

  async prepare() {
    if (this.busy()) return
    this.busy.set(true)
    this.error.set(null)
    try {
      this.copilot.set(await firstValueFrom(this.#models.prepareDefaultModelSetup(DefaultModelRole.Primary)))
    } catch (error) {
      this.error.set(getErrorMessage(error))
    } finally {
      this.busy.set(false)
    }
  }

  async refresh() {
    this.error.set(null)
    try {
      this.copilot.set(await firstValueFrom(this.#models.getDefaultModelSetup(DefaultModelRole.Primary)))
      this.changed.emit()
    } catch (error) {
      this.error.set(getErrorMessage(error))
    }
  }
}
