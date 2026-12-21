import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { Component, inject, signal } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import type {
  PluginApplicationDetail,
  PluginApplicationSetupInput,
  PluginApplicationToolsetSelection
} from '@xpert-ai/contracts'
import { XpDialogFrameImports, ZardButtonComponent } from '@xpert-ai/headless-ui'
import { ApplicationConnectorsComponent } from './app-connectors.component'
import { ApplicationToolsetsComponent } from './app-toolsets.component'

export type AdvancedTarget = { application: PluginApplicationSetupInput; detail: PluginApplicationDetail } & (
  | { kind: 'connector'; key: string }
  | { kind: 'toolset'; key: string }
)

/** Native credential controls stay outside the isolated application frame. Only the selected tool id is returned. */
@Component({
  standalone: true,
  imports: [
    ...XpDialogFrameImports,
    TranslateModule,
    ZardButtonComponent,
    ApplicationConnectorsComponent,
    ApplicationToolsetsComponent
  ],
  template: ` <section
    xpDialogLayout="standard"
    xpDialogPurpose="workflow"
    class="flex max-h-[85dvh] w-[min(36rem,calc(100vw-2rem))] flex-col"
  >
    <header xpDialogHeader>
      <h2 xpDialogHeading>{{ 'XP.Onboarding.ApplicationConfiguration' | translate }}</h2>
    </header>
    <div xpDialogBody class="min-h-0 overflow-y-auto">
      @if (data.kind === 'connector') {
        <xp-application-connectors
          [application]="data.application"
          [workspaceId]="data.detail.status.workspaceId"
          [requirements]="connectors"
          [canManage]="true"
          [(configuring)]="busy"
          (refresh)="dialog.close()"
        />
      } @else {
        <xp-application-toolsets
          [application]="data.application"
          [requirements]="tools"
          [editable]="!!data.detail.status.canDiscardConfiguration"
          [(configuring)]="busy"
          [(selections)]="selection"
          (refresh)="dialog.close(selection()[0])"
        />
      }
    </div>
    <footer xpDialogFooter>
      <button z-button zType="outline" [zDisabled]="busy()" (click)="dialog.close(selection()[0])">
        {{ 'XP.ACTIONS.Close' | translate }}
      </button>
    </footer>
  </section>`
})
export class ApplicationAdvancedDialogComponent {
  readonly data = inject<AdvancedTarget>(DIALOG_DATA)
  readonly dialog = inject<DialogRef<PluginApplicationToolsetSelection>>(DialogRef)
  readonly connectors =
    this.data.detail.preflight.connectorRequirements?.filter((item) => item.key === this.data.key) ?? []
  readonly tools = this.data.detail.preflight.toolsetRequirements?.filter((item) => item.key === this.data.key) ?? []
  readonly selection = signal<PluginApplicationToolsetSelection[]>([])
  readonly busy = signal(false)
}
