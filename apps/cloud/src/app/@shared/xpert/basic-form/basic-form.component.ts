import { CdkListboxModule } from '@angular/cdk/listbox'
import { CdkMenuModule } from '@angular/cdk/menu'
import { TextFieldModule } from '@angular/cdk/text-field'

import { ChangeDetectionStrategy, Component, computed, effect, inject, model, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { nonBlank } from '@xpert-ai/contracts'
import { ZardIconComponent, ZardInputDirective } from '@xpert-ai/headless-ui'
import {
  AiModelTypeEnum,
  convertToUrlPath,
  getErrorMessage,
  ICopilotModel,
  injectToastr,
  TAvatar,
  XpertAPIService
} from '@cloud/app/@core'
import { EmojiAvatarComponent } from '@cloud/app/@shared/avatar'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { debounceTime, filter, switchMap } from 'rxjs/operators'
import { BehaviorSubject } from 'rxjs'
import { CopilotModelSelectComponent } from '../../copilot/copilot-model-select/select.component'

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    FormsModule,
    TranslateModule,
    ZardInputDirective,
    CdkMenuModule,
    CdkListboxModule,
    TextFieldModule,
    EmojiAvatarComponent,
    CopilotModelSelectComponent
  ],
  selector: 'xpert-basic-form',
  templateUrl: 'basic-form.component.html',
  styleUrl: 'basic-form.component.scss',
  animations: [],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: []
})
export class XpertBasicFormComponent {
  eAiModelTypeEnum = AiModelTypeEnum
  readonly xpertService = inject(XpertAPIService)
  readonly #translate = inject(TranslateService)
  readonly #toastr = injectToastr()

  // Models
  readonly avatar = model<TAvatar>()
  readonly name = model<string>()
  readonly title = model<string>()
  readonly description = model<string>()
  readonly copilotModel = model<ICopilotModel>()

  readonly invalid = computed(
    () => this.checking() || !!this.error() || !this.name()?.trim() || !this.copilotModel()?.copilotId
  )
  readonly checking = signal(false)
  readonly error = signal<string>('')

  readonly name$ = new BehaviorSubject<string>(null)

  private nameSub = this.name$
    .pipe(
      filter(nonBlank),
      debounceTime(500),
      switchMap((name) => {
        this.checking.set(true)
        return this.xpertService.validateName(name)
      })
    )
    .subscribe({
      next: (valid) => {
        this.checking.set(false)
        if (!valid) {
          this.error.set(this.#translate.instant('XP.Xpert.IDNotAvailable', { Default: 'ID not available' }))
        }
      },
      error: (err) => {
        this.checking.set(false)
        this.#toastr.error(getErrorMessage(err))
      }
    })

  constructor() {
    effect(() => {
      const name = this.name()

      // If name is empty or not provided, clear error and don't validate
      // Only validate when user has entered content
      if (!name || name.trim() === '') {
        this.checking.set(false)
        this.error.set(null)
        return
      }

      this.checking.set(true)
      this.error.set(null)

      // Only validate if name is not blank
      if (!name || name.trim().length === 0) {
        this.checking.set(false)
        return
      }

      // Validate character set: only allow alphanumeric, dash, and spaces
      if (/[^a-zA-Z0-9-\s]/.test(name)) {
        this.error.set(
          this.#translate.instant('XP.Xpert.NameContainsNonAlpha', {
            Default: 'Name contains non (alphabetic | - | blank) characters'
          })
        )
        this.checking.set(false)
        return
      }

      // Validate length: convert to URL path and check minimum length
      const slug = convertToUrlPath(name)
      if (slug.length < 5) {
        this.error.set(this.#translate.instant('XP.Xpert.TooShort', { Default: 'Too short' }))
        this.checking.set(false)
        return
      }

      // If validation passes, trigger name availability check
      this.name$.next(name)
    })
  }
}
