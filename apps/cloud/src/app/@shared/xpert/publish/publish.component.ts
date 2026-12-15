import {
  ZardIconComponent,
  XpDialogFrameImports,
  ZardButtonComponent,
  XpDialogActionGroupDirective,
  CdkConfirmDeleteComponent,
  XpI18nPipe,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { DragDropModule } from '@angular/cdk/drag-drop'
import { CdkMenuModule } from '@angular/cdk/menu'
import { TextFieldModule } from '@angular/cdk/text-field'

import { ChangeDetectionStrategy, Component, effect, inject, model, signal, viewChild } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'

import { TranslateModule } from '@ngx-translate/core'
import { derivedAsync } from 'ngxtension/derived-async'
import { EMPTY, of, switchMap } from 'rxjs'
import {
  getErrorMessage,
  IIntegration,
  injectToastr,
  IntegrationService,
  IXpert,
  TIntegrationProvider,
  XpertAPIService
} from '../../../@core'
import { EmojiAvatarComponent, IconComponent } from '../../avatar'
import { IntegrationFormComponent } from '../../integration'
import { environment } from '@cloud/environments/environment'

/**
 * @deprecated use triggers in workflow instead
 */
@Component({
  standalone: true,
  selector: 'xpert-publish-dialog',
  templateUrl: './publish.component.html',
  imports: [
    ZardIconComponent,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    XpDialogActionGroupDirective,
    FormsModule,
    ReactiveFormsModule,
    DragDropModule,
    TextFieldModule,
    CdkMenuModule,
    TranslateModule,
    ...ZardTooltipImports,
    EmojiAvatarComponent,
    IconComponent,
    IntegrationFormComponent,
    XpI18nPipe
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertPublishComponent {
  readonly #dialogRef = inject(DialogRef)
  readonly #dialog = inject(Dialog)
  readonly #data = inject<{ xpert: IXpert }>(DIALOG_DATA)
  readonly #toastr = injectToastr()
  readonly integrationService = inject(IntegrationService)
  readonly xpertService = inject(XpertAPIService)
  readonly i18n = new XpI18nPipe()

  readonly xpertId = signal(this.#data.xpert.id)

  readonly #providers = toSignal(this.integrationService.getProviders(), { initialValue: [] })

  readonly integrationForm = viewChild(IntegrationFormComponent)
  readonly loading = signal(false)

  readonly providers = signal<TIntegrationProvider[]>([])

  readonly xpert = derivedAsync(() => {
    return this.xpertId() ? this.xpertService.getById(this.xpertId(), { relations: ['integrations'] }) : of(null)
  })
  readonly integrations = signal<IIntegration[]>([])

  readonly selectedIntegrations = signal<IIntegration[]>([])
  readonly integration = model<IIntegration>()

  constructor() {
    effect(() => {
      if (this.xpert()) {
        this.integrations.set(this.xpert().integrations)
      }
    })

    effect(
      () => {
        this.providers.set(this.#providers().filter((provider) => provider.webhook))
      },
      { allowSignalWrites: true }
    )

    effect(() => {
      if (this.selectedIntegrations()) {
        this.integration.set(this.selectedIntegrations()[0])
      }
    })
  }

  onStart(statement: string): void {
    this.#dialogRef.close(statement)
  }

  close() {
    this.#dialogRef.close()
  }

  selectIntegration(integration: IIntegration) {
    this.selectedIntegrations.set([integration])
  }

  addIntegration(provider: TIntegrationProvider) {
    if (!environment.pro && provider.pro) {
      return
    }
    const integration = {
      provider: provider.name,
      name: this.#data.xpert.name,
      description: this.#data.xpert.description,
      avatar: this.#data.xpert.avatar
    } as IIntegration

    this.selectedIntegrations.set([integration])
    this.integrations.update((state) => [...state, integration])
  }

  updateIntegration(integration: IIntegration) {
    this.selectedIntegrations.set([integration])
  }

  cancel() {
    this.selectedIntegrations.set([])
  }

  saveSelectedIntegration() {
    const form = this.integrationForm()?.formGroup
    if (this.loading() || !form || form.invalid || form.pristine) return
    this.save(form.value)
  }

  save(value: Partial<IIntegration>) {
    this.loading.set(true)
    this.xpertService
      .publishIntegration(this.#data.xpert.id, {
        ...value,
        options: {
          ...value.options,
          xpertId: this.#data.xpert.id
        }
      })
      .subscribe({
        next: (response) => {
          this.#toastr.success('XP.Xpert.XpertPublished', { Default: 'Xpert published successfully!' })
          this.loading.set(false)
          this.selectedIntegrations.set([response])
        },
        error: (error) => {
          this.#toastr.danger(getErrorMessage(error))
          this.loading.set(false)
        }
      })
  }

  remove(integration: IIntegration) {
    if (integration.id) {
      this.#dialog
        .open(CdkConfirmDeleteComponent, {
          backdropClass: 'backdrop-blur-xs-black',
          panelClass: 'xp-overlay-pane-dialog',
          maxWidth: 'calc(100vw - 2rem)',
          data: {
            value: integration.name,
            information: integration.description
          }
        })
        .closed.pipe(switchMap((confirm) => (confirm ? this.delete(integration.id) : EMPTY)))
        .subscribe({
          next: () => {
            this.#toastr.success('XP.Xpert.XpertPublishDeleted', { Default: 'Xpert publish deleted!' })
            this.loading.set(false)
            this.selectedIntegrations.set([])
            this.integrations.update((state) => state.filter((_) => _.id !== integration.id))
          },
          error: (error) => {
            this.#toastr.danger(getErrorMessage(error))
            this.loading.set(false)
          }
        })
    } else {
      this.selectedIntegrations.set([])
      this.integrations.update((state) => state.filter((_) => _ !== integration))
    }
  }

  delete(id: string) {
    this.loading.set(true)
    return this.xpertService.removeIntegration(this.#data.xpert.id, id)
  }
}
