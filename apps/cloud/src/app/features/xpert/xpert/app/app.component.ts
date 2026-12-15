import { Clipboard } from '@angular/cdk/clipboard'
import { Dialog } from '@angular/cdk/dialog'
import { CdkMenuModule } from '@angular/cdk/menu'

import { booleanAttribute, ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import { ZardIconComponent, OverlayAnimations, XpSpinComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'

import { TranslateModule } from '@ngx-translate/core'
import { QRCodeComponent } from 'apps/cloud/src/app/@shared/qrcode'
import { EMPTY, switchMap, tap } from 'rxjs'
import {
  ENTERPRISE_H5_PLATFORM_DEFINITIONS,
  getErrorMessage,
  injectApiBaseUrl,
  injectToastr,
  routeAnimations,
  TChatApp,
  XpertAPIService
} from '../../../../@core'
import { EmojiAvatarComponent } from '../../../../@shared/avatar'
import { XpertDevelopAppComponent, XpertDevelopEmbeddedComponent } from '../develop'
import { XpertComponent } from '../xpert.component'

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    RouterModule,
    CdkMenuModule,
    EmojiAvatarComponent,
    ...ZardTooltipImports,
    XpSpinComponent,
    QRCodeComponent
  ],
  selector: 'xpert-app',
  templateUrl: './app.component.html',
  styleUrl: 'app.component.scss',
  animations: [routeAnimations, ...OverlayAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertAppComponent {
  readonly xpertService = inject(XpertAPIService)
  readonly #toastr = injectToastr()
  readonly xpertComponent = inject(XpertComponent)
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly #clipboard = inject(Clipboard)
  readonly #dialog = inject(Dialog)
  readonly apiBaseUrl = injectApiBaseUrl()

  readonly small = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  readonly xpert = this.xpertComponent.latestXpert

  readonly avatar = computed(() => this.xpert()?.avatar)
  readonly appUrl = computed(() => window.location.origin + '/x-chatkit/x/' + this.xpert()?.slug)
  readonly app = computed(() => this.xpert()?.app)
  readonly enterpriseH5Links = computed(() =>
    ENTERPRISE_H5_PLATFORM_DEFINITIONS.filter(({ platform }) => this.app()?.channels?.[platform]?.enabled).map(
      (definition) => ({
        ...definition,
        url: `${window.location.origin}/x-chatkit/h5/${definition.platform}/${this.xpert()?.slug}`
      })
    )
  )
  readonly published = computed(() => !!this.xpert()?.publishAt)
  readonly enabledApp = computed(() => this.app()?.enabled)

  readonly loading = signal(false)

  preview() {
    window.open(this.appUrl(), '_blank')
  }

  updateApp(value: Partial<TChatApp>) {
    this.loading.set(true)
    const app = { ...(this.app() ?? {}), ...value }
    this.xpertService.updateChatApp(this.xpert().id, app).subscribe({
      next: () => {
        this.loading.set(false)
        this.xpertComponent.latestXpert.update((state) => ({ ...state, app }))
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

  openEmbedded() {
    this.#dialog
      .open(XpertDevelopEmbeddedComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          xpert: this.xpert()
        }
      })
      .closed.subscribe({
        next: () => {}
      })
  }

  openChatApp() {
    this.loading.set(true)
    this.#dialog
      .open(XpertDevelopAppComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          app: this.app()
        }
      })
      .closed.pipe(
        switchMap((app) =>
          app
            ? this.xpertService
                .updateChatApp(this.xpert().id, app)
                .pipe(tap(() => this.xpert.update((state) => ({ ...state, app }))))
            : EMPTY
        )
      )
      .subscribe({
        next: () => {},
        error: (err) => {
          this.loading.set(false)
          this.#toastr.error(getErrorMessage(err))
        },
        complete: () => {
          this.loading.set(false)
        }
      })
  }
}
