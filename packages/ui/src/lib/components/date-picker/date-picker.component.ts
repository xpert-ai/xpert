import { DatePipe } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  forwardRef,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
  ViewEncapsulation,
  type TemplateRef
} from '@angular/core'
import { NG_VALUE_ACCESSOR, type ControlValueAccessor } from '@angular/forms'

import type { ClassValue } from 'clsx'

import { XP_DIALOG_CONTEXT } from '../dialog/dialog-context'
import { dialogControlVariants } from '../dialog/dialog-frame.variants'

import { ZardButtonComponent, type ZardButtonTypeVariants } from '../button'
import { ZardCalendarComponent } from '../calendar'
import { injectUiI18nService } from '../../core/i18n/ui-i18n.service'
import type { ZardDatePickerSizeVariants } from './date-picker.variants'
import { ZardIconComponent } from '../icon'
import { ZardPopoverComponent, ZardPopoverDirective } from '../popover'
import { mergeClasses, noopFn } from '../../utils/merge-classes'

/**
 * Height overrides for date-picker sizes.
 *
 * These heights intentionally differ from button size variants to accommodate
 * the date-picker UI:
 * - default: h-9 (vs button h-8)
 * - lg: h-11 (vs button h-9)
 *
 * The `mergeClasses` utility (tailwind-merge) resolves class conflicts,
 * allowing these values to override the base button heights defined in
 * `ZardDatePickerSizeVariants`.
 */
const HEIGHT_BY_SIZE: Record<ZardDatePickerSizeVariants, string> = {
  xs: 'h-7',
  sm: 'h-8',
  default: 'h-9',
  lg: 'h-11'
}

@Component({
  selector: 'z-date-picker, [z-date-picker]',
  imports: [ZardButtonComponent, ZardCalendarComponent, ZardPopoverComponent, ZardPopoverDirective, ZardIconComponent],
  template: `
    <button
      z-button
      type="button"
      [zType]="zType()"
      [zSize]="zSize()"
      [zDisabled]="disabled()"
      [class]="buttonClasses()"
      zPopover
      #popoverDirective="zPopover"
      [zContent]="calendarTemplate"
      zTrigger="click"
      (zVisibleChange)="onPopoverVisibilityChange($event)"
      [attr.aria-expanded]="open()"
      [attr.aria-haspopup]="true"
      [attr.aria-label]="chooseDateAriaLabel()"
    >
      <z-icon zType="huge-calendar" />
      <span [class]="textClasses()">
        {{ displayText() }}
      </span>
    </button>

    <ng-template #calendarTemplate>
      <z-popover [class]="popoverClasses()">
        <z-calendar
          #calendar
          class="border-0"
          [value]="value()"
          [minDate]="minDate()"
          [maxDate]="maxDate()"
          [disabled]="disabled()"
          (dateChange)="onDateChange($event)"
        />
      </z-popover>
    </ng-template>
  `,
  providers: [
    DatePipe,
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => ZardDatePickerComponent),
      multi: true
    }
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  host: {
    '[class]': 'class()'
  },
  exportAs: 'zDatePicker'
})
export class ZardDatePickerComponent implements ControlValueAccessor {
  private readonly dialog = inject(XP_DIALOG_CONTEXT, { optional: true })
  private readonly datePipe = inject(DatePipe)
  private readonly i18n = injectUiI18nService()

  readonly calendarTemplate = viewChild.required<TemplateRef<unknown>>('calendarTemplate')
  readonly popoverDirective = viewChild.required<ZardPopoverDirective>('popoverDirective')
  readonly calendar = viewChild<ZardCalendarComponent>('calendar')

  readonly open = signal(false)
  readonly class = input<ClassValue>('')
  readonly zType = input<ZardButtonTypeVariants>('outline')
  readonly zSize = input<ZardDatePickerSizeVariants>('default')
  readonly value = model<Date | null>(null)
  readonly placeholder = input<string | null>(null)
  readonly zFormat = input<string>('MMMM d, yyyy')
  readonly minDate = input<Date | null>(null)
  readonly maxDate = input<Date | null>(null)
  readonly disabled = model<boolean>(false)

  readonly dateChange = output<Date | null>()

  private onChange: (value: Date | null) => void = noopFn
  private onTouched: () => void = noopFn
  protected readonly defaultPlaceholder = computed(() =>
    this.i18n.t('datePicker.chooseDate', { Default: 'Choose date' })
  )
  protected readonly chooseDateAriaLabel = this.defaultPlaceholder

  protected readonly buttonClasses = computed(() => {
    const hasValue = !!this.value()
    const size = this.zSize()
    const height = HEIGHT_BY_SIZE[size]
    return mergeClasses(
      'justify-start text-left font-normal',
      !hasValue && 'text-muted-foreground',
      height,
      'w-full min-w-[240px]',
      this.dialog ? [dialogControlVariants({ kind: 'single' }), 'min-w-0'] : ''
    )
  })

  protected readonly textClasses = computed(() => {
    const hasValue = !!this.value()
    return mergeClasses(!hasValue && 'text-muted-foreground')
  })

  protected readonly popoverClasses = computed(() => mergeClasses('w-auto p-0'))

  protected readonly displayText = computed(() => {
    const date = this.value()
    if (!date) {
      return this.placeholder() ?? this.defaultPlaceholder()
    }
    return this.formatDate(date, this.zFormat())
  })

  protected onDateChange(date: Date | Date[]): void {
    // Date picker always uses single mode, so we can safely cast
    const singleDate = Array.isArray(date) ? (date[0] ?? null) : date
    this.value.set(singleDate)
    this.onChange(singleDate)
    this.onTouched()
    this.dateChange.emit(singleDate)

    this.popoverDirective().hide()
  }

  protected onPopoverVisibilityChange(visible: boolean): void {
    this.open.set(visible)
    if (visible) {
      setTimeout(() => {
        this.calendar()?.resetNavigation()
      })
    }
  }

  private formatDate(date: Date, format: string): string {
    return this.datePipe.transform(date, format, undefined, this.i18n.language()) ?? ''
  }

  writeValue(value: Date | null): void {
    this.value.set(value)
  }

  registerOnChange(fn: (value: Date | null) => void): void {
    this.onChange = fn
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled)
  }
}
