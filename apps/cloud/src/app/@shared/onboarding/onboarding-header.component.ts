import { Component, input, output } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardStepperImports } from '@xpert-ai/headless-ui'

@Component({
  standalone: true,
  selector: 'xp-onboarding-header',
  host: { class: 'sticky top-0 z-10 block w-full shrink-0 bg-background' },
  imports: [TranslateModule, ...ZardStepperImports],
  template: `
    <header
      class="mx-auto grid w-full max-w-[1440px] grid-cols-[3rem_minmax(0,1fr)_7rem] items-start gap-x-4 gap-y-4 px-4 py-4 sm:grid-cols-[minmax(7rem,1fr)_minmax(0,680px)_minmax(7rem,1fr)] sm:px-8"
    >
      <img src="/assets/icon.png" alt="Xpert" class="col-start-1 row-start-1 size-12 object-contain" />
      <z-stepper
        class="isolate col-span-3 col-start-1 row-start-2 min-w-0 [--z-stepper-item-max-width:15rem] [&_[role=tabpanel]]:hidden sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:mt-1.5"
        zSize="sm"
        [linear]="true"
        [selectedIndex]="activeStep()"
        (selectedIndexChange)="selectStep($event)"
        orientation="horizontal"
      >
        <z-step [completed]="activeStep() > 0" [editable]="false">
          <ng-template zStepLabel>{{ 'XP.Onboarding.WhatCallYou' | translate }}?</ng-template>
        </z-step>
        <z-step [completed]="activeStep() > 1" [editable]="canEditModel()">
          <ng-template zStepLabel>{{ 'XP.Onboarding.ConfigureAiModel' | translate }}</ng-template>
        </z-step>
        <z-step [completed]="false" [editable]="false">
          <ng-template zStepLabel>{{ 'XP.Onboarding.InitializeApplications' | translate }}</ng-template>
        </z-step>
      </z-stepper>
    </header>
  `
})
export class OnboardingHeaderComponent {
  readonly activeStep = input<0 | 1 | 2>(0)
  readonly canEditModel = input(false)
  readonly selectedIndexChange = output<number>()

  selectStep(index: number) {
    if (index === 1 && this.activeStep() === 2 && this.canEditModel()) this.selectedIndexChange.emit(index)
  }
}
