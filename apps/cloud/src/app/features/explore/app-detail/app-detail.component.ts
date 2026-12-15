import { A11yModule } from '@angular/cdk/a11y'
import { Dialog, DialogModule, DialogRef } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  TemplateRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import { injectPluginAPI, IPluginComponentDefinition } from '@cloud/app/@core/state'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { AppNotificationsComponent } from '@cloud/app/@shared/applications/app-notifications.component'
import { ApplicationConnectorsComponent } from '@cloud/app/@shared/applications/app-connectors.component'
import { ApplicationSetupFormComponent } from '@cloud/app/@shared/applications/app-setup-form.component'
import { ApplicationSetupState } from '@cloud/app/@shared/applications/app-setup-state'
import {
  XpDialogFrameImports,
  XpI18nPipe,
  ZardAccordionImports,
  ZardButtonComponent,
  ZardIconComponent,
  ZardSelectImports
} from '@xpert-ai/headless-ui'
import { PluginMarketplaceMcpProviderComponent } from '../../setting/plugins/marketplace/marketplace-mcp-provider.component'
import {
  isRuntimeNativeMcp,
  runtimeMcpProviderDescription,
  runtimeMcpProviderKey,
  runtimeMcpProviderName,
  runtimeMcpProviderToolCount
} from '../../setting/plugins/marketplace/runtime-mcp-provider.util'
import { ApplicationUpdateComponent } from './app-update.component'
import { ExploreScopeComponent } from '../explore-scope.component'

/** Marketplace detail and governed initialization surface for a trusted plugin App. */
@Component({
  standalone: true,
  selector: 'xp-application-detail',
  imports: [
    A11yModule,
    DialogModule,
    ApplicationSetupFormComponent,
    ApplicationConnectorsComponent,
    AppNotificationsComponent,
    ApplicationUpdateComponent,
    CommonModule,
    FormsModule,
    RouterLink,
    TranslateModule,
    IconComponent,
    XpI18nPipe,
    ...XpDialogFrameImports,
    ...ZardAccordionImports,
    ZardButtonComponent,
    ZardIconComponent,
    ...ZardSelectImports,
    PluginMarketplaceMcpProviderComponent,
    ExploreScopeComponent
  ],
  templateUrl: './app-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block w-full min-h-full bg-background' }
})
export class ApplicationDetailComponent extends ApplicationSetupState {
  readonly #dialog = inject(Dialog)
  readonly setupTemplate = viewChild<TemplateRef<unknown>>('setupDialog')
  #setupDialogRef: DialogRef | undefined
  #destroyed = false

  constructor() {
    super()
    inject(DestroyRef).onDestroy(() => {
      this.#destroyed = true
      this.#setupDialogRef?.close()
    })
    effect(() => {
      const open = this.setupOpen()
      const template = this.setupTemplate()
      untracked(() => {
        if (open && template && !this.#setupDialogRef) {
          const ref = this.#dialog.open(template, {
            panelClass: 'xp-overlay-pane-dialog',
            backdropClass: 'backdrop-blur-xs-black',
            maxWidth: 'calc(100vw - 32px)',
            ariaLabelledBy: 'application-setup-title',
            disableClose: true
          })
          this.#setupDialogRef = ref
          ref.backdropClick.subscribe(() => void this.closeSetup())
          ref.keydownEvents.subscribe((event) => {
            if (event.key === 'Escape') void this.closeSetup()
          })
          ref.closed.subscribe(() => {
            if (this.#setupDialogRef === ref) this.#setupDialogRef = undefined
            if (!this.#destroyed) this.setupOpen.set(false)
          })
        } else if ((!open || !template) && this.#setupDialogRef) {
          this.#setupDialogRef.close()
        }
      })
    })
  }

  readonly #pluginAPI = injectPluginAPI()
  readonly #translate = inject(TranslateService)
  readonly mcpProviders = signal<IPluginComponentDefinition[]>([])

  protected override resetPresentation() {
    this.mcpProviders.set([])
  }

  protected override loadPresentation(pluginName: string, version: number) {
    return this.loadMcpProviders(pluginName, version)
  }

  readonly reloadMcpProviders = () => {
    const pluginName = this.application()?.pluginName
    if (pluginName) void this.loadMcpProviders(pluginName)
  }

  async loadMcpProviders(pluginName: string, version = this.loadVersion) {
    try {
      const result = await firstValueFrom(this.#pluginAPI.getPluginComponents(pluginName))
      if (version === this.loadVersion) this.mcpProviders.set((result.items ?? []).filter(isRuntimeNativeMcp))
    } catch {
      if (version === this.loadVersion) this.mcpProviders.set([])
    }
  }

  mcpProviderName(component: IPluginComponentDefinition) {
    return runtimeMcpProviderName(component)
  }

  mcpProviderDescription(component: IPluginComponentDefinition) {
    return runtimeMcpProviderDescription(component)
  }

  mcpProviderKey(component: IPluginComponentDefinition) {
    return runtimeMcpProviderKey(component)
  }

  mcpProviderToolCount(component: IPluginComponentDefinition) {
    return runtimeMcpProviderToolCount(component)
  }

  developerLabel() {
    return this.#translate.instant('XP.Explore.Application.DeveloperLabel', {
      Default: 'Developer: {{developer}}',
      developer: this.presentation()?.developer || 'XpertAI'
    })
  }
}
