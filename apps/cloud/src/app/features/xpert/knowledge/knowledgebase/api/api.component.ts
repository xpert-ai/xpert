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
  getErrorMessage,
  injectApiBaseUrl,
  injectToastr,
  resolveAbsoluteApiUrl,
  routeAnimations,
  XpertAPIService
} from '../../../../../@core'
import { XpertDevelopApiKeyComponent } from '../../../xpert/develop'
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
  selector: 'xpert-knowledgebase-api',
  templateUrl: './api.component.html',
  styleUrl: 'api.component.scss',
  animations: [routeAnimations, ...OverlayAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertKBAPIComponent {
  readonly xpertService = inject(XpertAPIService)
  readonly #toastr = injectToastr()
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly #clipboard = inject(Clipboard)
  readonly #dialog = inject(Dialog)
  readonly apiBaseUrl = injectApiBaseUrl()

  // Inputs
  readonly id = input<string>('')

  readonly apiUrl = computed(() => resolveAbsoluteApiUrl('/api/ai/', environment.API_BASE_URL))
  readonly small = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  readonly loading = signal(false)

  copy(content: string) {
    this.#clipboard.copy(content)
    this.#toastr.info({ code: 'XP.Xpert.Copied', default: 'Copied' })
  }

  openApiReference() {
    window.open(this.apiBaseUrl + '/swg', '_blank')
  }

  openApiKey() {
    this.#dialog
      .open(XpertDevelopApiKeyComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        data: {
          id: this.id(),
          type: ApiKeyBindingType.KNOWLEDGEBASE
        }
      })
      .closed.subscribe({
        next: () => {
          //
        }
      })
  }
}
