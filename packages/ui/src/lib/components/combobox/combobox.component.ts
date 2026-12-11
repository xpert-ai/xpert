import { NgTemplateOutlet } from '@angular/common'
import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  Directive,
  ElementRef,
  forwardRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  runInInjectionContext,
  signal,
  TemplateRef,
  viewChild,
  ViewEncapsulation
} from '@angular/core'
import { FormsModule, NG_VALUE_ACCESSOR, type ControlValueAccessor } from '@angular/forms'

import { NgIcon, provideIcons, type IconName } from '@ng-icons/core'
import { lucideCheck, lucideChevronsUpDown } from '@ng-icons/lucide'
import type { ClassValue } from 'clsx'
import { ZardIconComponent } from '../icon'

import { XP_DIALOG_CONTEXT } from '../dialog/dialog-context'
import { dialogControlVariants } from '../dialog/dialog-frame.variants'

import { mergeClasses } from '../../utils/merge-classes'
import { ZardButtonComponent, type ZardButtonTypeVariants, type ZardButtonSizeVariants } from '../button'
import {
  ZardCommandComponent,
  ZardCommandEmptyComponent,
  ZardCommandInputComponent,
  ZardCommandListComponent,
  ZardCommandOptionComponent,
  ZardCommandOptionGroupComponent,
  type ZardCommandOption
} from '../command'
import { ZardEmptyComponent } from '../empty'
import { ZardPopoverComponent, ZardPopoverDirective } from '../popover'
import { comboboxVariants, type ZardComboboxWidthVariants } from './combobox.variants'

export interface ZardComboboxOption {
  value: string
  label: string
  disabled?: boolean
  icon?: IconName
  command?: string
  data?: unknown
}

export interface ZardComboboxGroup {
  label?: string
  options: ZardComboboxOption[]
}

export interface ZardComboboxOptionContext {
  $implicit: ZardComboboxOption
  option: ZardComboboxOption
  selected: boolean
}

@Directive({
  selector: 'ng-template[zComboboxOption]',
  standalone: true
})
export class ZardComboboxOptionTemplateDirective {
  readonly template = inject<TemplateRef<ZardComboboxOptionContext>>(TemplateRef)
}

@Component({
  selector: 'z-combobox',
  imports: [
    ZardIconComponent,
    FormsModule,
    NgTemplateOutlet,
    NgIcon,
    ZardButtonComponent,
    ZardCommandComponent,
    ZardCommandInputComponent,
    ZardCommandListComponent,
    ZardCommandEmptyComponent,
    ZardCommandOptionComponent,
    ZardCommandOptionGroupComponent,
    ZardPopoverDirective,
    ZardPopoverComponent,
    ZardEmptyComponent
  ],
  template: `
    <button
      type="button"
      z-button
      zPopover
      role="combobox"
      [zContent]="popoverContent"
      [zMatchTriggerWidth]="true"
      [zType]="buttonVariant()"
      [zSize]="zSize()"
      [class]="buttonClasses()"
      [zDisabled]="disabledState()"
      [attr.aria-expanded]="open()"
      [attr.aria-haspopup]="'listbox'"
      [attr.aria-controls]="'combobox-listbox'"
      [attr.aria-label]="ariaLabel() || 'Select option'"
      [attr.aria-describedby]="ariaDescribedBy()"
      [attr.aria-autocomplete]="searchable() ? 'list' : 'none'"
      [attr.aria-activedescendant]="null"
      (zVisibleChange)="setOpen($event)"
      #popoverTrigger
    >
      <span class="flex-1 truncate text-left">
        {{ displayValue() ?? placeholder() }}
      </span>
      <z-icon zType="huge-chevrons-up-down" class="ml-2 size-4 shrink-0 opacity-50" />
    </button>

    <ng-template #popoverContent>
      <z-popover [class]="popoverClasses()">
        <z-command class="min-h-auto border-0 shadow-none" (zCommandSelected)="handleSelect($event)" #commandRef>
          @if (searchable()) {
            <z-command-input [placeholder]="searchPlaceholder()" #commandInputRef />
          }

          <z-command-list id="combobox-listbox" role="listbox">
            @if (emptyText()) {
              <z-command-empty>
                <z-empty [zDescription]="emptyText()" />
              </z-command-empty>
            }

            @for (group of groups(); track group.label ?? $index) {
              @if (group.label) {
                <z-command-option-group [zLabel]="group.label" #commandGroup>
                  @for (option of group.options; track option.value) {
                    <ng-container
                      [ngTemplateOutlet]="commandOption"
                      [ngTemplateOutletContext]="{
                        $implicit: option,
                        commandInstance: commandRef,
                        groupInstance: commandGroup
                      }"
                    />
                  }
                </z-command-option-group>
              } @else {
                @for (option of group.options; track option.value) {
                  <ng-container
                    [ngTemplateOutlet]="commandOption"
                    [ngTemplateOutletContext]="{
                      $implicit: option,
                      commandInstance: commandRef
                    }"
                  />
                }
              }
            } @empty {
              @if (options().length > 0) {
                @for (option of options(); track option.value) {
                  <ng-container
                    [ngTemplateOutlet]="commandOption"
                    [ngTemplateOutletContext]="{
                      $implicit: option,
                      commandInstance: commandRef
                    }"
                  />
                }
              }
            }
          </z-command-list>
        </z-command>
      </z-popover>
    </ng-template>

    <ng-template #commandOption let-option let-cmd="commandInstance" let-grp="groupInstance">
      <z-command-option
        [zValue]="option.value"
        [zLabel]="option.label"
        [zCommand]="option.command ?? ''"
        [zDisabled]="option.disabled ?? false"
        [zIcon]="option.icon"
        [parentCommand]="cmd"
        [commandGroup]="grp"
        [attr.aria-selected]="option.value === currentValue()"
      >
        @if (optionTemplate(); as optionTemplateRef) {
          <ng-container
            [ngTemplateOutlet]="optionTemplateRef.template"
            [ngTemplateOutletContext]="{
              $implicit: option,
              option: option,
              selected: option.value === currentValue()
            }"
          />
          @if (option.value === currentValue()) {
            <z-icon zType="huge-check" class="ml-auto size-4 shrink-0" />
          }
        } @else {
          @if (option.icon) {
            @if (option.icon.startsWith('huge-')) {
              <z-icon [zType]="option.icon" class="mr-2 size-4 shrink-0 opacity-70" />
            } @else {
              <ng-icon [name]="option.icon" class="mr-2 shrink-0 opacity-70" />
            }
          }
          <span class="flex-1 truncate">{{ option.label }}</span>
          @if (option.value === currentValue()) {
            <z-icon zType="huge-check" class="ml-auto size-4 shrink-0" />
          }
        }
      </z-command-option>
    </ng-template>
  `,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => ZardComboboxComponent),
      multi: true
    }
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  viewProviders: [provideIcons({ lucideChevronsUpDown, lucideCheck })],
  host: {
    '[class]': 'classes()',
    '(document:keydown.escape)': 'onDocumentKeyDown($event)',
    '(keydown.escape)': 'onKeyDownEscape($event)',
    '(keydown.{arrowdown,arrowup,enter,home,end,pageup,pagedown,space}.prevent)': 'onKeyDown($event)',
    '(keydown.tab)': 'onKeyDown($event)'
  },
  exportAs: 'zCombobox'
})
export class ZardComboboxComponent implements ControlValueAccessor {
  private readonly dialog = inject(XP_DIALOG_CONTEXT, { optional: true })
  private readonly injector = inject(Injector)

  readonly class = input<ClassValue>('')
  readonly buttonVariant = input<ZardButtonTypeVariants>('outline')
  /** Size of the trigger, independent of the popup width. */
  readonly zSize = input<Extract<ZardButtonSizeVariants, 'xs' | 'sm' | 'default' | 'lg'>>('default')
  readonly zWidth = input<ZardComboboxWidthVariants>('default')
  readonly placeholder = input<string>('Select...')
  readonly searchPlaceholder = input<string>('Search...')
  readonly emptyText = input<string>('No results found.')
  readonly zDisabled = input(false, { transform: booleanAttribute })
  readonly zClearable = input(true, { transform: booleanAttribute })
  readonly searchable = input(true, { transform: booleanAttribute })
  readonly value = input<string | null>()
  readonly options = input<ZardComboboxOption[]>([])
  readonly groups = input<ZardComboboxGroup[]>([])
  readonly ariaLabel = input<string>('')
  readonly ariaDescribedBy = input<string>('')

  readonly zValueChange = output<string | null>()
  readonly zComboSelected = output<ZardComboboxOption>()

  readonly popoverDirective = viewChild.required('popoverTrigger', { read: ZardPopoverDirective })
  readonly buttonRef = viewChild.required('popoverTrigger', { read: ElementRef })
  readonly commandRef = viewChild('commandRef', { read: ZardCommandComponent })
  readonly commandInputRef = viewChild('commandInputRef', { read: ZardCommandInputComponent })
  readonly optionTemplate = contentChild(ZardComboboxOptionTemplateDirective)

  protected readonly disabledState = linkedSignal(() => this.zDisabled())
  protected readonly internalValue = signal<string | null>(null)
  protected readonly open = signal(false)

  protected readonly classes = computed(() =>
    mergeClasses(
      comboboxVariants({
        zWidth: this.zWidth()
      }),
      this.class()
    )
  )

  protected readonly buttonClasses = computed(() =>
    mergeClasses('w-full justify-between', this.dialog ? dialogControlVariants({ kind: 'single' }) : '')
  )

  protected readonly popoverClasses = computed(() => 'w-full p-0')

  // Explicit null clears a controlled selection; only an omitted input uses the form/internal value.
  protected readonly currentValue = computed(() => (this.value() === undefined ? this.internalValue() : this.value()))

  protected readonly displayValue = computed(() => {
    const currentValue = this.currentValue()
    if (!currentValue) {
      return null
    }

    // Search in groups first
    if (this.groups().length) {
      for (const group of this.groups()) {
        const option = group.options.find((opt) => opt.value === currentValue)
        if (option) {
          return option.label
        }
      }
    }

    // Then search in flat options
    const option = this.options().find((opt) => opt.value === currentValue)
    return option?.label ?? null
  })

  private onChange: (value: string | null) => void = () => {
    // ControlValueAccessor implementation
  }

  private onTouched: () => void = () => {
    // ControlValueAccessor implementation
  }

  setOpen(open: boolean) {
    this.open.set(open)
    if (open) {
      runInInjectionContext(this.injector, () =>
        afterNextRender(() => {
          const commandRef = this.commandRef()
          if (commandRef) {
            // Refresh options to ensure they're detected
            commandRef.refreshOptions()
            // Focus on search input if searchable, otherwise on command component
            if (this.searchable()) {
              this.commandInputRef()?.focus()
            } else {
              commandRef.focus()
            }
          }
        })
      )
    }
  }

  handleSelect(commandOption: ZardCommandOption) {
    const selectedValue = commandOption.value as string

    // Toggle behavior - if same value is selected, clear it
    const newValue = this.zClearable() && selectedValue === this.currentValue() ? null : selectedValue

    this.internalValue.set(newValue)
    this.onChange(newValue)
    this.zValueChange.emit(newValue)

    // Emit the combobox option if we have a selection
    if (newValue) {
      let selectedOption: ZardComboboxOption | undefined

      if (this.groups().length > 0) {
        for (const group of this.groups()) {
          selectedOption = group.options.find((opt) => opt.value === newValue)
          if (selectedOption) {
            break
          }
        }
      } else {
        selectedOption = this.options().find((opt) => opt.value === newValue)
      }

      if (selectedOption) {
        this.zComboSelected.emit(selectedOption)
      }
    }

    // Close the popover
    this.popoverDirective().hide()

    // Return focus to the combobox button after selection
    this.buttonRef().nativeElement.focus()
  }

  onKeyDownEscape(event: Event): void {
    if (this.open()) {
      event.preventDefault()
      event.stopPropagation()
      this.popoverDirective().hide()
      this.buttonRef().nativeElement.focus()
    } else if (!this.dialog && this.currentValue()) {
      event.preventDefault()
      event.stopPropagation()
      this.internalValue.set(null)
      this.onChange(null)
      this.zValueChange.emit(null)
    }
  }

  onKeyDown(e: Event) {
    if (this.disabledState()) {
      return
    }

    const { key, ctrlKey, altKey, metaKey } = e as KeyboardEvent

    // Handle different keyboard events based on combobox state
    if (this.open()) {
      // When popover is open
      switch (key) {
        case 'Tab':
          // Allow tab to close and move to next element
          this.popoverDirective().hide()
          break
        case 'ArrowDown':
        case 'ArrowUp':
        case 'Enter':
        case 'Home':
        case 'End':
        case 'PageUp':
        case 'PageDown':
          // Forward navigation to command component
          this.commandRef()?.onKeyDown(e as KeyboardEvent)
          break
      }
    } else {
      // When popover is closed
      switch (key) {
        case 'ArrowDown':
        case 'ArrowUp':
        case 'Enter':
        case ' ': // Space key
          this.popoverDirective().show()
          break
        default:
          // For searchable comboboxes, open and start typing
          if (this.searchable() && key.length === 1 && !ctrlKey && !altKey && !metaKey) {
            this.popoverDirective().show()
            // Let the command input handle the character after opening
            runInInjectionContext(this.injector, () =>
              afterNextRender(() => {
                const inputElement = this.commandInputRef()
                if (inputElement) {
                  inputElement.searchInput().nativeElement.value = key
                  inputElement.updateParentComponents(key)
                  inputElement.focus()
                }
              })
            )
          }
          break
      }
    }
  }

  // needed when component loses focus by keyboard.
  onDocumentKeyDown(event: Event) {
    // Close on Escape from anywhere when this combobox is open
    if (this.open()) {
      const target = event.target as Element
      const buttonElement = this.buttonRef().nativeElement
      // Only handle if not already handled by the component itself
      if (!buttonElement.contains(target)) {
        this.popoverDirective().hide()
        this.buttonRef().nativeElement.focus()
      }
    }
  }

  // ControlValueAccessor implementation
  writeValue(value: string | null): void {
    this.internalValue.set(value)
  }

  registerOnChange(fn: (value: string | null) => void): void {
    this.onChange = fn
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabledState.set(isDisabled)
  }
}
