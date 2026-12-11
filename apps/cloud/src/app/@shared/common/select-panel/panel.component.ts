import { CdkListboxModule, ListboxValueChangeEvent } from '@angular/cdk/listbox'
import { CdkMenu, CdkMenuModule, CdkMenuTrigger } from '@angular/cdk/menu'
import { CommonModule } from '@angular/common'
import {
  booleanAttribute,
  Component,
  computed,
  contentChild,
  inject,
  input,
  model,
  output,
  TemplateRef,
  ViewChild
} from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ZardIconComponent, XpHighlightDirective } from '@xpert-ai/headless-ui'
import {
  buildListboxOptions,
  debouncedSignal,
  formatSelectOptionValue,
  hasSelectOptionValue,
  ZardSearchInputComponent,
  XpI18nPipe,
  TSelectOption
} from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { NgxControlValueAccessor } from 'ngxtension/control-value-accessor'

/**
 *
 */
@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    CdkListboxModule,
    CdkMenuModule,
    XpHighlightDirective,
    XpI18nPipe,
    ZardSearchInputComponent
  ],
  selector: 'xp-select-panel',
  templateUrl: 'panel.component.html',
  styleUrls: ['panel.component.scss'],
  hostDirectives: [NgxControlValueAccessor]
})
export class XpSelectPanelComponent {
  protected cva = inject<NgxControlValueAccessor<any>>(NgxControlValueAccessor)
  readonly i18n = new XpI18nPipe()

  // Inputs
  readonly selectOptions = input<TSelectOption<any>[]>()
  readonly multiple = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  readonly readonly = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  readonly searchable = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  // Output
  readonly selected = output<any>()

  // Children
  @ViewChild(TemplateRef, { static: true })
  public template!: TemplateRef<CdkMenu>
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
    this.selected.emit(value)
    if (!this.multiple() && trigger) {
      trigger.close()
    }
  }
}
