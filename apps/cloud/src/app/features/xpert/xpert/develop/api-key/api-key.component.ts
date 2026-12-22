import { Clipboard } from '@angular/cdk/clipboard'
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import {
  ZardIconComponent,
  CdkConfirmDeleteComponent,
  MaskPipe,
  XpDialogActionGroupDirective,
  XpDialogFrameImports,
  XpSpinComponent,
  ZardButtonComponent,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'

import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'

import { TranslateModule, TranslateService } from '@ngx-translate/core'
import {
  type ApiKeyTarget,
  ApiKeyService,
  DateFormatPipe,
  DateRelativePipe,
  getErrorMessage,
  IApiKey,
  injectToastr
} from 'apps/cloud/src/app/@core'
import { EMPTY, firstValueFrom } from 'rxjs'
import { switchMap } from 'rxjs/operators'

import { derivedAsync } from 'ngxtension/derived-async'

type ApiKeyListItem = IApiKey & { copied?: boolean }

const EMPTY_API_KEYS: ApiKeyListItem[] = []

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    ...XpDialogFrameImports,
    XpDialogActionGroupDirective,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    ...ZardTooltipImports,
    ZardButtonComponent,
    XpSpinComponent,
    MaskPipe,
    DateFormatPipe,
    DateRelativePipe
  ],
  selector: 'xpert-develop-api-key',
  templateUrl: './api-key.component.html',
  styleUrl: 'api-key.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertDevelopApiKeyComponent {
  readonly #dialogRef = inject(DialogRef, { optional: true })
  readonly #dialog = inject(Dialog)
  readonly #data = inject<ApiKeyTarget | null>(DIALOG_DATA, { optional: true })
  readonly apiKeyService = inject(ApiKeyService)
  readonly #clipboard = inject(Clipboard)
  readonly #toastr = injectToastr()
  readonly #translate = inject(TranslateService)

  readonly workspaceId = input<string | null>(null)
  readonly subjectName = input<string | null>(null)
  readonly showCloseButton = input(true)

  readonly target = computed<ApiKeyTarget | null>(() => {
    const workspaceId = this.workspaceId()
    return workspaceId ? { kind: 'workspace', workspaceId } : this.#data
  })
  readonly isWorkspaceBinding = computed(() => this.target()?.kind === 'workspace')

  readonly refreshVersion = signal(0)
  readonly keys = derivedAsync<ApiKeyListItem[]>(
    async () => {
      this.refreshVersion()

      const target = this.target()
      return target ? firstValueFrom(this.apiKeyService.list(target)) : EMPTY_API_KEYS
    },
    { initialValue: EMPTY_API_KEYS }
  )

  readonly loading = signal(false)

  createApiKey() {
    const target = this.target()
    if (!target) return
    this.loading.set(true)
    this.apiKeyService.create(target).subscribe({
      next: () => {
        this.loading.set(false)
        this.refreshVersion.update((value) => value + 1)
      },
      error: (error) => {
        this.loading.set(false)
        this.#toastr.error(getErrorMessage(error))
      }
    })
  }

  delete(key: ApiKeyListItem) {
    const target = this.target()
    if (!target) return
    this.#dialog
      .open(CdkConfirmDeleteComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        width: '480px',
        maxWidth: 'calc(100vw - 2rem)',
        data: {
          title: this.#translate.instant('XP.Xpert.DeleteApiKey', { Default: 'Delete this api key?' }),
          information: this.#translate.instant('XP.Xpert.ActionUndone', { Default: 'This action cannot be undone.' })
        }
      })
      .closed.pipe(
        switchMap((confirm) => {
          if (confirm) {
            this.loading.set(true)
            return this.apiKeyService.revoke(target, key.id)
          }
          return EMPTY
        })
      )
      .subscribe({
        next: () => {
          this.loading.set(false)
          this.refreshVersion.update((value) => value + 1)
        },
        error: (error) => {
          this.loading.set(false)
          this.#toastr.error(getErrorMessage(error))
        }
      })
  }

  copy(key: ApiKeyListItem) {
    this.#clipboard.copy(key.token)
    this.#toastr.info({ code: 'XP.KEY_WORDS.Copied', default: 'Copied' })
    key.copied = true
  }

  close() {
    this.#dialogRef?.close()
  }
}
