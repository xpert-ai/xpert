import { Component, effect, inject, input, output, untracked } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { XpI18nPipe, ZardButtonComponent, ZardIconComponent } from '@xpert-ai/headless-ui'
import { ApplicationSetupState } from './app-setup-state'
import { ApplicationSetupFormComponent } from './app-setup-form.component'
import { SetupApplicationFlowService } from '@cloud/app/@core/services/setup-application-flow.service'

/** Reuses the governed application form without leaving the onboarding directory. */
@Component({
  standalone: true,
  selector: 'xp-application-setup-inline',
  host: { class: 'block min-w-0' },
  imports: [TranslateModule, XpI18nPipe, ZardButtonComponent, ZardIconComponent, ApplicationSetupFormComponent],
  template: `
    @if (loading() && !detail()) {
      <p role="status" class="py-8 text-sm text-muted-foreground">
        {{ 'XP.Explore.Application.LoadingDetails' | translate }}
      </p>
    } @else if (detail(); as appDetail) {
      <div class="space-y-6">
        @if (presentation()?.longDescription; as description) {
          <p class="max-w-prose whitespace-pre-line text-sm leading-6 text-muted-foreground">
            {{ description | i18n }}
          </p>
        }
        @if (presentation()?.features?.length) {
          <ul class="grid gap-4 sm:grid-cols-2">
            @for (feature of presentation()?.features; track feature.key) {
              <li class="min-w-0">
                <p class="text-sm font-semibold">{{ feature.title | i18n }}</p>
                <p class="mt-1 text-sm leading-6 text-muted-foreground">{{ feature.description | i18n }}</p>
              </li>
            }
          </ul>
        }
        <section
          class="border-t border-border pt-6"
          [attr.aria-label]="'XP.Onboarding.ApplicationResources' | translate"
        >
          <h3 class="text-base font-semibold">{{ 'XP.Onboarding.ApplicationResources' | translate }}</h3>
          <ul class="mt-3 space-y-2">
            @for (resource of initializationSteps(); track $index) {
              <li class="flex items-start gap-2 text-sm leading-6 text-muted-foreground">
                <z-icon zType="check" class="mt-1 shrink-0" aria-hidden="true" />
                <span>{{ resource | i18n }}</span>
              </li>
            }
          </ul>
        </section>
        <section
          class="border-t border-border pt-6"
          [attr.aria-label]="'XP.Onboarding.ApplicationConfiguration' | translate"
        >
          <h3 class="mb-5 text-lg font-semibold">{{ 'XP.Onboarding.ApplicationConfiguration' | translate }}</h3>
          @if (isReady() && !settingsOnly()) {
            <p role="status" class="flex items-center gap-2 text-sm text-text-success">
              <z-icon zType="circle-check" aria-hidden="true" />
              {{ 'XP.Onboarding.ApplicationInitializedDescription' | translate }}
            </p>
            @if (needsSettings() && appDetail.status.initializationAccess === 'allowed') {
              <button z-button zType="outline" class="mt-4" (click)="settingsOnly.set(true)">
                {{ 'XP.Explore.Application.OrganizationSetup.Complete' | translate }}
              </button>
            }
          } @else {
            <xp-application-setup-form [state]="this" [compact]="true" [inline]="true" />
          }
        </section>
      </div>
    } @else {
      <p role="alert" class="py-4 text-sm text-destructive">
        {{ setupError() || ('XP.Explore.Application.DetailsUnavailable' | translate) }}
      </p>
      <button z-button zType="outline" (click)="load()">{{ 'XP.Onboarding.ApplicationRetry' | translate }}</button>
    }
  `
})
export class ApplicationSetupInlineComponent extends ApplicationSetupState {
  readonly refreshVersion = input(0)
  readonly busyChange = output<boolean>()
  readonly #flows = inject(SetupApplicationFlowService)

  constructor() {
    super()
    let revision: number | undefined
    effect(() => {
      const next = this.refreshVersion()
      if (revision !== undefined && revision !== next) untracked(() => void this.load({ preserveSetup: true }))
      revision = next
    })
    effect(() => this.busyChange.emit(this.initializing() || this.configuringToolsets() || this.discarding()))
  }

  override async initialize() {
    const app = this.application()
    if (!app || !this.canSubmit() || !this.setupContext) return
    const flow = this.#flows.begin(app.pluginName, app.appName)
    this.#flows.update(flow, 'configuring')
    this.setupContext.operationId = flow.operationId
    await super.initialize()
  }
}
