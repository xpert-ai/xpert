import { CdkListboxModule, ListboxValueChangeEvent } from '@angular/cdk/listbox'
import { CdkMenuModule, CdkMenuTrigger } from '@angular/cdk/menu'
import { CommonModule } from '@angular/common'
import { booleanAttribute, Component, computed, contentChild, inject, input, model, TemplateRef } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { XpHighlightDirective } from '@xpert-ai/headless-ui'
import {
  buildListboxOptions,
  debouncedSignal,
  formatSelectOptionValue,
  hasSelectOptionValue,
  ZardSearchInputComponent,
  ZardIconComponent,
  XpDensityDirective,
  XpI18nPipe,
  TSelectOption
} from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { NgxControlValueAccessor } from 'ngxtension/control-value-accessor'

/**
 * @deprecated use z-select instead
 */
@Component({
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    CdkListboxModule,
    CdkMenuModule,
    XpHighlightDirective,
    XpI18nPipe,
    ZardSearchInputComponent,
    ZardIconComponent
  ],
  selector: 'xp-select',
  templateUrl: 'select.component.html',
  styleUrls: ['select.component.scss'],
  hostDirectives: [NgxControlValueAccessor, XpDensityDirective],
  inputs: ['small', 'large'],
  host: {
    '[class.inline]': 'inline()'
  }
})
export class XpSelectComponent {
  protected cva = inject<NgxControlValueAccessor<any>>(NgxControlValueAccessor)
  readonly i18n = new XpI18nPipe()

  // Inputs
  readonly placeholder = input<string>()
  readonly selectOptions = input<TSelectOption<any>[]>()
  readonly multiple = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  readonly inline = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  readonly nullable = input<boolean, boolean | string>(true, {
    transform: booleanAttribute
  })

  readonly icon = input<string>()

  readonly readonly = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  readonly searchable = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  // Children
  readonly optionTemplate = contentChild('option', { read: TemplateRef })

  // States
  readonly search = model<string>()
  readonly searchTerm = debouncedSignal(this.search, 300)
  readonly listboxOptions = computed(() => buildListboxOptions(this.selectOptions(), this.values()))
  readonly filteredOptions = computed(() => {
    const options = this.listboxOptions()
    const searchTerm = this.searchTerm()?.toLowerCase()
    if (!searchTerm) {
      return options
    }

    return options.filter((option) => {
      const label = this.i18n.transform(option.label)
      const description = this.i18n.transform(option.description)
      const value = formatSelectOptionValue(option.value).toLowerCase()
      return (
        label?.toLowerCase().includes(searchTerm) ||
        description?.toLowerCase().includes(searchTerm) ||
        value.includes(searchTerm) ||
        hasSelectOptionValue(this.values(), option.value)
      )
    })
  })

  readonly selectedOptions = computed(() =>
    this.values()?.map((value) => this.listboxOptions().find((_) => _.value === value) ?? { value })
  )

  readonly values = computed(() => {
    if (this.multiple()) {
      return this.cva.value$()
    } else {
      return this.cva.value$() ? [this.cva.value$()] : []
    }
  })

  readonly _disabled = this.cva.disabled$

  selectValues(event: ListboxValueChangeEvent<unknown>) {
    if (this.multiple()) {
      this.cva.value$.set([...event.value])
    } else {
      this.cva.value$.set(event.value[0] ?? null)
    }
  }

  selectOption(trigger: CdkMenuTrigger, value: any) {
    if (!this.multiple()) {
      trigger.close()
    }
  }

  clear() {
    this.cva.writeValue(this.multiple() ? [] : null)
  }
}
