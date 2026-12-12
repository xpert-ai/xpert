import { Component, inject, viewChild } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import { BosiOnboardingComponent } from '@cloud/app/@shared/xpert/bosi-onboarding/bosi-onboarding.component'
import { OrganizationEntryComponent } from './organization-entry.component'

@Component({
  standalone: true,
  selector: 'xp-personal-bosi-page',
  host: { class: 'flex min-h-full w-full min-w-0 flex-col text-foreground' },
  imports: [TranslateModule, ZardButtonComponent, BosiOnboardingComponent],
  template: `
    @if (flow.entry.context(); as context) {
      @if (context.canCreateBosi && flow.task() === 'bosi') {
        <main class="flex min-h-0 flex-1 flex-col">
          <p class="px-6 pt-6 text-center text-sm text-muted-foreground">
            {{ 'XP.EntryOnboarding.PersonalScope' | translate: { name: context.organization.name } }}
          </p>
          <xp-bosi-onboarding
            class="min-h-0 flex-1"
            [draft]="context.personal.bosi"
            [saveDraft]="flow.saveBosiDraft"
            (completed)="flow.advance()"
          />
        </main>
        <footer class="sticky bottom-0 flex shrink-0 justify-center bg-background px-6 py-4">
          <button z-button zType="ghost" [zDisabled]="flow.busy() || !!wizard()?.busy()" (click)="flow.deferBosi()">
            {{ 'XP.EntryOnboarding.BosiLater' | translate }}
          </button>
        </footer>
      }
    }
  `
})
export class PersonalBosiPageComponent {
  readonly flow = inject(OrganizationEntryComponent)
  readonly wizard = viewChild(BosiOnboardingComponent)
}
