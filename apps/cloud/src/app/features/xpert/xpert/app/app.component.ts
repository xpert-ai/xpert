import { Clipboard } from '@angular/cdk/clipboard'
import { Dialog } from '@angular/cdk/dialog'
import { CdkMenuModule } from '@angular/cdk/menu'

import { booleanAttribute, ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import { ZardIconComponent, OverlayAnimations, XpSpinComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'

import { TranslateModule } from '@ngx-translate/core'
import { QRCodeComponent } from 'apps/cloud/src/app/@shared/qrcode'
import { chatAppChanges } from './chat-app-settings'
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

  updateApp(value: Partial<TChatApp>, snapshot = this.xpert()) {
    if (!snapshot || this.xpert()?.id !== snapshot.id || !Object.keys(value).length) {
      this.loading.set(false)
      return
    }
    this.loading.set(true)
    const reload = () => {
      this.loading.set(false)
      if (this.xpert()?.id === snapshot.id) this.xpertComponent.xpertService.refresh()
    }
    this.xpertService
      .updateChatApp(snapshot.id, value, snapshot.updatedAt, snapshot.app?.publicWorkbenchOnly)
      .subscribe({
        next: reload,
        error: (err) => {
          reload()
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
    const snapshot = this.xpert()
    if (!snapshot) return
    this.loading.set(true)
    this.#dialog
      .open(XpertDevelopAppComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          app: snapshot.app
        }
      })
      .closed.subscribe((app: TChatApp | undefined) => {
        if (app) this.updateApp(chatAppChanges(snapshot.app, app), snapshot)
        else this.loading.set(false)
      })
  }
}
