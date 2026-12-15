import { Component, inject } from '@angular/core'
import { DialogRef } from '@angular/cdk/dialog'
import { Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { XpDialogFrameImports, ZardButtonComponent } from '@xpert-ai/headless-ui'
import { AssistantBindingService } from '@cloud/app/@core/services/assistant-binding.service'
import {
  BosiOnboardingComponent,
  BosiOnboardingResult
} from '@cloud/app/@shared/xpert/bosi-onboarding/bosi-onboarding.component'

@Component({
  selector: 'xp-bosi-setup-wizard',
  standalone: true,
  imports: [BosiOnboardingComponent, TranslateModule, ZardButtonComponent, ...XpDialogFrameImports],
  template: `<div xpDialogLayout="wide" class="w-full max-w-3xl">
    <header xpDialogHeader>
      <h2 xpDialogHeading>Bosi</h2>
      <button
        xpDialogCloseButton
        z-button
        zType="ghost"
        (click)="close()"
        [attr.aria-label]="'XP.ACTIONS.Close' | translate"
      >
        ×
      </button>
    </header>
    <section xpDialogBody><xp-bosi-onboarding (completed)="finish($event)" /></section>
  </div>`
})
export class BosiSetupWizardComponent {
  private readonly ref = inject(DialogRef)
  private readonly router = inject(Router)
  private readonly bindings = inject(AssistantBindingService)
  close() {
    this.ref.close()
  }
  async finish(result: BosiOnboardingResult) {
    this.bindings.refreshPersonalBinding()
    await this.router.navigate(result.threadId ? ['/chat/bosi/assistant', result.threadId] : ['/chat/bosi/c'])
    this.close()
  }
}
