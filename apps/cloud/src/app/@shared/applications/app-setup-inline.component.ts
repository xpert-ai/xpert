import { NgTemplateOutlet } from '@angular/common'
import { Component, computed, effect, inject, input, output, untracked } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import {
  ZardAccordionImports,
  ZardLoaderComponent,
  XpI18nPipe,
  ZardButtonComponent,
  ZardIconComponent
} from '@xpert-ai/headless-ui'
import { APPLICATION_SETUP_NAVIGATION } from './application-setup-navigation'
import { ApplicationSetupState } from './app-setup-state'
import { ApplicationSetupFormComponent } from './app-setup-form.component'
import { SetupApplicationFlowService } from '@cloud/app/@core/services/setup-application-flow.service'

/** Reuses the governed application form without leaving the onboarding directory. */
@Component({
  standalone: true,
  selector: 'xp-application-setup-inline',
  host: { class: 'block min-w-0' },
  imports: [
    NgTemplateOutlet,
    ...ZardAccordionImports,
    ZardLoaderComponent,
    TranslateModule,
    XpI18nPipe,
    ZardButtonComponent,
    ZardIconComponent,
    ApplicationSetupFormComponent
  ],
  templateUrl: './app-setup-inline.component.html'
})
export class ApplicationSetupInlineComponent extends ApplicationSetupState {
  readonly organizationPage = !!inject(APPLICATION_SETUP_NAVIGATION, { optional: true })
  readonly multipleModels = computed(() => {
    const { primary, embedding, vision, speechToText } = this.modelRequirements()
    return [primary, embedding, vision, speechToText].filter(Boolean).length > 1
  })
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
    effect(() =>
      this.busyChange.emit(
        this.initializing() || this.configuringToolsets() || this.configuringConnectors() || this.discarding()
      )
    )
  }

  override async initialize() {
    if (this.isReady()) return super.initialize()
    const app = this.application()
    if (!app || !this.canSubmit() || !this.setupContext) return
    const flow = this.#flows.begin(app.pluginName, app.appName)
    this.#flows.update(flow, 'configuring')
    this.setupContext.operationId = flow.operationId
    await super.initialize()
  }
}
