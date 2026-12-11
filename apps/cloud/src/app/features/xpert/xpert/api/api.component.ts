import { Clipboard } from '@angular/cdk/clipboard'
import { Dialog } from '@angular/cdk/dialog'
import { CdkMenuModule } from '@angular/cdk/menu'

import { booleanAttribute, ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import { ZardIconComponent, OverlayAnimations } from '@xpert-ai/headless-ui'
import { XpSpinComponent } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { environment } from '@cloud/environments/environment'
import {
  ApiKeyBindingType,
  derivedHelpUrl,
  getErrorMessage,
  injectToastr,
  resolveAbsoluteApiUrl,
  routeAnimations,
  TChatApi,
  XpertAPIService
} from '../../../../@core'
import { XpertDevelopApiKeyComponent } from '../develop'
import { XpertComponent } from '../xpert.component'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    RouterModule,
    CdkMenuModule,
    ...ZardTooltipImports,
    XpSpinComponent
  ],
  selector: 'xpert-api',
  templateUrl: './api.component.html',
  styleUrl: 'api.component.scss',
  animations: [routeAnimations, ...OverlayAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertAPIComponent {
  readonly xpertService = inject(XpertAPIService)
  readonly #toastr = injectToastr()
  readonly xpertComponent = inject(XpertComponent)
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly #clipboard = inject(Clipboard)
  readonly #dialog = inject(Dialog)
  readonly apiReferenceUrl = derivedHelpUrl(() => `/api-reference/aiv1/post-apiaiv1kb`)

  readonly xpert = this.xpertComponent.latestXpert

  readonly avatar = computed(() => this.xpert()?.avatar)
  readonly apiUrl = computed(() => resolveAbsoluteApiUrl('/api/ai/', environment.API_BASE_URL))
  readonly api = computed(() => this.xpert()?.api)
  readonly enabledApi = computed(() => !this.api()?.disabled)
  readonly small = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  readonly loading = signal(false)

  updateApi(value: Partial<TChatApi>) {
    this.loading.set(true)
    const api = { ...(this.api() ?? {}), ...value }
    this.xpertService.updateChatApi(this.xpert().id, api).subscribe({
      next: () => {
        this.loading.set(false)
        this.xpertComponent.latestXpert.update((state) => ({ ...state, api }))
      },
      error: (err) => {
        this.loading.set(false)
        this.#toastr.error(getErrorMessage(err))
      }
    })
  }

  copy(content: string) {
    this.#clipboard.copy(content)
    this.#toastr.info({ code: 'XP.Xpert.Copied', default: 'Copied' })
  }

  openApiReference() {
    window.open(this.apiReferenceUrl(), '_blank')
  }

  openApiKey() {
    this.#dialog
      .open(XpertDevelopApiKeyComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        data: {
          type: ApiKeyBindingType.ASSISTANT,
          id: this.xpert().id
        }
      })
      .closed.subscribe({
        next: () => {
          //
        }
      })
  }
}
