import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { Component, inject } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import type { PluginApplicationStatusSummary } from '@xpert-ai/contracts'
import { XpDialogFrameImports, XpI18nPipe, ZardButtonComponent, ZardIconComponent } from '@xpert-ai/headless-ui'
import { ApplicationSetupState } from './app-setup-state'
import { ApplicationSetupFormComponent } from './app-setup-form.component'
import { APPLICATION_SETUP_CONTEXT, type ApplicationSetupContext } from './app-setup-context'

@Component({
  standalone: true,
  selector: 'xp-application-setup-dialog',
  host: { class: 'block min-w-0' },
  providers: [
    {
      provide: APPLICATION_SETUP_CONTEXT,
      useFactory: (): ApplicationSetupContext => {
        const data = inject<Pick<ApplicationSetupContext, 'pluginName' | 'appName' | 'operationId'>>(DIALOG_DATA)
        const ref = inject<DialogRef<PluginApplicationStatusSummary>>(DialogRef)
        return { ...data, close: (status) => ref.close(status) }
      }
    }
  ],
  imports: [
    TranslateModule,
    XpI18nPipe,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    ZardIconComponent,
    ApplicationSetupFormComponent
  ],
  template: `
    <div
      xpDialogLayout="standard"
      xpDialogPurpose="workflow"
      class="w-[min(36rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)]"
    >
      <header xpDialogHeader>
        <h2 xpDialogHeading>{{ application()?.displayName | i18n }}</h2>
        <p xpDialogDescription>{{ 'XP.Onboarding.ApplicationConfiguration' | translate }}</p>
        <button
          xpDialogCloseButton
          z-button
          zType="ghost"
          zSize="icon"
          type="button"
          [zDisabled]="initializing() || configuringToolsets() || discarding()"
          [attr.aria-label]="'XP.ACTIONS.Close' | translate"
          (click)="closeSetup()"
        >
          <z-icon zType="x" />
        </button>
      </header>
      @if (loading() && !detail()) {
        <div xpDialogBody role="status">{{ 'XP.Explore.Application.LoadingDetails' | translate }}</div>
      } @else if (detail()) {
        <xp-application-setup-form class="flex min-h-0 flex-1 flex-col" [state]="this" [compact]="true" />
      } @else {
        <div xpDialogBody role="alert">
          {{ setupError() || ('XP.Explore.Application.DetailsUnavailable' | translate) }}
        </div>
        <footer xpDialogFooter>
          <button z-button type="button" (click)="load()">{{ 'XP.Onboarding.ApplicationRetry' | translate }}</button>
        </footer>
      }
    </div>
  `
})
export class ApplicationSetupDialogComponent extends ApplicationSetupState {}
