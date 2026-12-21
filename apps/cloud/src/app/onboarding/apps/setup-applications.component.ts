import { Component, DestroyRef, effect, inject, signal } from '@angular/core'
import { ActivatedRoute, Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import { getErrorMessage, Store } from '@cloud/app/@core'
import { applicationSetupTarget } from '@cloud/app/@core/routing/application-setup-target'
import { OnboardingProgressService } from '@cloud/app/@core/services/onboarding-progress.service'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { ApplicationManagementHostComponent } from '@cloud/app/@shared/applications/application-management-host.component'
import { OnboardingHeaderComponent } from '@cloud/app/@shared/onboarding/onboarding-header.component'

/** The route guard selects the persisted default organization. Only this guide completes system onboarding. */
@Component({
  standalone: true,
  imports: [ApplicationManagementHostComponent, OnboardingHeaderComponent, TranslateModule, ZardButtonComponent],
  host: { class: 'flex h-full min-h-0 w-full min-w-0 flex-col' },
  template: `
    <xp-onboarding-header
      [activeStep]="2"
      [canEditModel]="!busy() && !finishing()"
      (selectedIndexChange)="changeStep($event)"
    />
    @if (error()) {
      <p role="alert" class="mx-auto text-destructive">{{ error() }}</p>
    }
    @if (scope.key() === initial && id) {
      <xp-application-management-host mode="system" [hostId]="id" (busy)="busy.set($event)" (finished)="finish()" />
    } @else {
      <button class="m-auto" z-button (click)="restore()">{{ 'XP.ACTIONS.Retry' | translate }}</button>
    }
  `
})
export class SetupApplicationsPageComponent {
  private readonly progress = inject(OnboardingProgressService)
  private readonly router = inject(Router)
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap
  private readonly destroy = inject(DestroyRef)
  private readonly returnUrl = applicationSetupTarget(this.params.get('returnUrl'))
  readonly scope = inject(ApplicationScopeService)
  readonly initial = this.scope.key()
  readonly id = inject(Store).organizationId
  readonly busy = signal(false)
  readonly finishing = signal(false)
  readonly error = signal('')

  constructor() {
    effect(() => {
      if (this.scope.key() !== this.initial) this.busy.set(false)
    })
  }
  changeStep(index: number) {
    if (index === 1 && !this.busy() && !this.finishing())
      void this.router.navigate(['/onboarding/models'], {
        queryParams: this.returnUrl ? { returnUrl: this.returnUrl } : undefined
      })
  }

  async restore() {
    try {
      await this.progress.restore()
    } catch (error) {
      this.error.set(getErrorMessage(error))
    }
  }

  async finish() {
    if (this.busy() || this.finishing() || this.scope.key() !== this.initial) return
    this.finishing.set(true)
    this.error.set('')
    try {
      if (this.params.get('returnTo') === 'bosi') {
        await this.router.navigate(['/chat/bosi'], {
          queryParams: {
            onboarding: 'bosi',
            workspaceDataScope: this.params.get('workspaceDataScope') === 'user' ? 'user' : 'shared'
          }
        })
        return
      }
      await this.progress.finish()
      if (!this.destroy.destroyed && this.scope.key() === this.initial)
        await this.router.navigateByUrl(this.returnUrl ?? '/')
    } catch (error) {
      this.error.set(getErrorMessage(error))
    } finally {
      this.finishing.set(false)
    }
  }
}
