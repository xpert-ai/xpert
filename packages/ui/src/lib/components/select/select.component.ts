import { Overlay, OverlayModule, OverlayPositionBuilder, type OverlayRef } from '@angular/cdk/overlay'
import { TemplatePortal } from '@angular/cdk/portal'
import { isPlatformBrowser } from '@angular/common'
import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChildren,
  DestroyRef,
  ElementRef,
  effect,
  forwardRef,
  inject,
  Injector,
  input,
  model,
  type OnDestroy,
  output,
  PLATFORM_ID,
  runInInjectionContext,
  signal,
  type TemplateRef,
  viewChild,
  ViewContainerRef
} from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms'

import type { ClassValue } from 'clsx'
import { filter } from 'rxjs'

import { ZardBadgeComponent } from '../badge'
import { ZardIconComponent } from '../icon'
import { ZardSelectItemComponent } from './select-item.component'
import {
  selectContentVariants,
  selectTriggerVariants,
  selectVariants,
  type ZardSelectSizeVariants
} from './select.variants'
import { injectUiI18nService } from '../../core/i18n/ui-i18n.service'
import { mergeClasses } from '../../utils/merge-classes'
import { XP_DIALOG_CONTEXT } from '../dialog/dialog-context'
import { dialogControlVariants, dialogTypography } from '../dialog/dialog-frame.variants'

type OnTouchedType = () => void
export type ZardSelectValue = string | number
type OnChangeType = (value: ZardSelectValue | ZardSelectValue[]) => void

const COMPACT_MODE_WIDTH_THRESHOLD = 100

@Component({
  selector: 'z-select, [z-select]',
  imports: [OverlayModule, ZardBadgeComponent, ZardIconComponent],
  template: `
    <button
      type="button"
      role="combobox"
      aria-controls="dropdown"
      [class]="triggerClasses()"
      [disabled]="zDisabled()"
      [attr.aria-expanded]="isOpen()"
      [attr.aria-haspopup]="'listbox'"
      [attr.data-placeholder]="!zValue() ? '' : null"
      (blur)="!isOpen() && isFocus.set(false)"
      (click)="toggle()"
      (focus)="onFocus()"
    >
      <span class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        @for (label of selectedLabels(); track label) {
          @if (zMultiple()) {
            <z-badge zType="secondary">
              <span class="truncate">{{ label }}</span>
            </z-badge>
          } @else {
            <span class="truncate">{{ label }}</span>
          }
        } @empty {
          <span class="text-muted-foreground truncate">{{ displayPlaceholder() }}</span>
        }
      </span>
      @if (showClear()) {
        <span class="size-4 shrink-0" aria-hidden="true"></span>
      } @else {
        <z-icon zType="huge-chevron-down" zSize="lg" class="opacity-50" />
      }
    </button>

    @if (showClear()) {
      <button
        type="button"
        class="absolute right-2 top-1/2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground"
        [attr.aria-label]="clearSelectionLabel()"
        [attr.title]="clearSelectionLabel()"
        (click)="clearSelection($event)"
        (keydown)="$event.stopPropagation()"
      >
        <z-icon zType="huge-close" class="size-4" />
      </button>
    }

    <ng-template #dropdownTemplate>
      <div
        id="dropdown"
        [class]="contentClasses()"
        role="listbox"
        [attr.data-state]="'open'"
        (keydown.{arrowdown,arrowup,enter,space,escape,home,end}.prevent)="onDropdownKeydown($event)"
        tabindex="-1"
      >
        @if (zSearchable()) {
          <div class="flex items-center gap-2 border-b px-2.5 pb-1 pt-1.5">
            <z-icon zType="huge-search" class="shrink-0 opacity-50" />
            <input
              #searchInput
              class="h-8 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              [placeholder]="searchPlaceholderText()"
              [value]="searchTerm()"
              (input)="onSearchInput($event)"
              (keydown)="onSearchInputKeydown($event)"
            />
          </div>
        }
        <div class="p-1">
          <ng-content />
        </div>
        @if (zSearchable() && searchTerm() && !visibleItemsCount()) {
          <div class="px-2 py-4 text-center text-sm text-muted-foreground">{{ searchEmptyText() }}</div>
        }
      </div>
    </ng-template>
  `,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => ZardSelectComponent),
      multi: true
    }
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-active]': 'isFocus() ? "" : null',
    '[attr.data-disabled]': 'zDisabled() ? "" : null',
    '[attr.data-state]': 'isOpen() ? "open" : "closed"',
    '[class]': 'classes()',
    '(keydown.{enter,space,arrowdown,arrowup,escape}.prevent)': 'onTriggerKeydown($event)'
  }
})
export class ZardSelectComponent implements ControlValueAccessor, OnDestroy {
  private readonly dialog = inject(XP_DIALOG_CONTEXT, { optional: true })
  private readonly destroyRef = inject(DestroyRef)
  private readonly elementRef = inject(ElementRef<HTMLElement>)
  private readonly injector = inject(Injector)
  private readonly overlay = inject(Overlay)
  private readonly overlayPositionBuilder = inject(OverlayPositionBuilder)
  private readonly viewContainerRef = inject(ViewContainerRef)
  private readonly platformId = inject(PLATFORM_ID)
  private readonly i18n = injectUiI18nService()

  readonly dropdownTemplate = viewChild.required<TemplateRef<void>>('dropdownTemplate')
  readonly selectItems = contentChildren(ZardSelectItemComponent)

  private overlayRef?: OverlayRef
  private portal?: TemplatePortal

  readonly class = input<ClassValue>('')
  readonly zClearable = input(false, { transform: booleanAttribute })
  readonly zDisabled = input(false, { transform: booleanAttribute })
  readonly zLabel = input<string>('')
  readonly zMaxLabelCount = input<number>(1)
  readonly zMultiple = input<boolean>(false)
  readonly zPlaceholder = input<string>()
  readonly zSearchable = input(false, { transform: booleanAttribute })
  readonly zSearchPlaceholder = input<string>()
  readonly zSearchEmptyText = input<string>()
  readonly zSize = input<ZardSelectSizeVariants>('default')
  readonly zValue = model<ZardSelectValue | ZardSelectValue[]>(this.zMultiple() ? [] : '')

  readonly zSelectionChange = output<ZardSelectValue | ZardSelectValue[]>()

  protected readonly showClear = computed(() => {
    const value = this.zValue()
    return (
      this.zClearable() &&
      !this.zDisabled() &&
      (Array.isArray(value) ? value.length > 0 : value !== '' && value != null)
    )
  })
  protected readonly clearSelectionLabel = computed(() =>
    this.i18n.t('xp-ui:select.clearSelection', { Default: 'Clear selection' })
  )

  readonly isOpen = signal(false)
  readonly focusedIndex = signal(-1)
  readonly searchTerm = signal('')
  readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput')
  protected readonly isFocus = signal(false)
  protected readonly isCompact = signal(false)
  private readonly syncSelectItems = effect(() => {
    const size = this.zSize()
    const hostWidth = this.elementRef.nativeElement.offsetWidth || 0
    const compact = hostWidth <= COMPACT_MODE_WIDTH_THRESHOLD

    this.isCompact.set(compact)

    for (const [index, item] of this.selectItems().entries()) {
      item.setSelectHost({
        selectedValue: () =>
          this.zMultiple() ? (this.zValue() as ZardSelectValue[]) : [this.zValue() as ZardSelectValue],
        selectItem: (value: ZardSelectValue, label: string) => this.selectItem(value, label),
        navigateTo: () => this.navigateTo(item, index),
        isItemVisible: (value: ZardSelectValue) => this.isItemVisible(value)
      })
      item.zSize.set(size)
      item.zMode.set(compact ? 'compact' : 'normal')
    }
  })

  isItemVisible(value: ZardSelectValue): boolean {
    const term = this.searchTerm().toLowerCase().trim()
    if (!term) {
      return true
    }

    const values = this.zMultiple() ? (this.zValue() as ZardSelectValue[]) : [this.zValue() as ZardSelectValue]
    if (values.includes(value)) {
      return true
    }

    const item = this.selectItems().find((candidate) => candidate.zValue() === value)
    return !!item && item.label().toLowerCase().includes(term)
  }

  protected readonly visibleItemsCount = computed(() => {
    if (!this.zSearchable() || !this.searchTerm()) {
      return this.selectItems().length
    }
    return this.selectItems().filter((item) => this.isItemVisible(item.zValue())).length
  })

  protected readonly searchPlaceholderText = computed(
    () =>
      this.zSearchPlaceholder() ??
      this.i18n.t('xp-ui:select.searchPlaceholder', {
        Default: 'Search...'
      })
  )

  protected readonly searchEmptyText = computed(
    () =>
      this.zSearchEmptyText() ??
      this.i18n.t('xp-ui:select.noResults', {
        Default: 'No results found.'
      })
  )

  protected onFocus(): void {
    if (this.isCompact()) {
      this.isFocus.set(true)
    }
  }

  // Compute the label based on selected value
  readonly selectedLabels = computed<string[]>(() => {
    const selectedValue = this.zValue()
    if (this.zMultiple() && Array.isArray(selectedValue)) {
      return this.provideLabelsForMultiselectMode(selectedValue)
    }

    return this.provideLabelForSingleSelectMode(selectedValue as ZardSelectValue)
  })

  readonly displayPlaceholder = computed(
    () =>
      this.zPlaceholder() ??
      this.i18n.t('xp-ui:select.placeholder', {
        Default: 'Select an option...'
      })
  )

  private onChange: OnChangeType = (_value: ZardSelectValue | ZardSelectValue[]) => {
    // ControlValueAccessor onChange callback
  }

  private onTouched: OnTouchedType = () => {
    // ControlValueAccessor onTouched callback
  }

  protected readonly classes = computed(() => mergeClasses(selectVariants(), this.class()))
  protected readonly contentClasses = computed(() =>
    mergeClasses(selectContentVariants(), this.dialog ? dialogTypography : '')
  )
  protected readonly triggerClasses = computed(() =>
    mergeClasses(
      selectTriggerVariants({
        zSize: this.zSize()
      }),
      this.dialog ? dialogControlVariants({ kind: this.zMultiple() ? 'multiple' : 'single' }) : ''
    )
  )

  ngOnDestroy() {
    this.destroyOverlay()
  }

  onTriggerKeydown(event: Event) {
    const { key } = event as KeyboardEvent
    switch (key) {
      case 'Enter':
      case ' ':
      case 'ArrowDown':
      case 'ArrowUp':
        if (!this.isOpen()) {
          this.open()
        }
        break
      case 'Escape':
        if (this.isOpen()) {
          event.stopPropagation()
          this.close()
        }
        break
    }
  }

  onDropdownKeydown(e: Event) {
    const { key } = e as KeyboardEvent
    const items = this.getSelectItems()

    switch (key) {
      case 'ArrowDown':
        this.navigateItems(1, items)
        break
      case 'ArrowUp':
        this.navigateItems(-1, items)
        break
      case 'Enter':
      case ' ':
        this.selectFocusedItem(items)
        break
      case 'Escape':
        // The popup owns this Escape; the parent Dialog must remain open.
        e.stopPropagation()
        this.close()
        this.focusButton()
        break
      case 'Home':
        this.focusFirstItem(items)
        break
      case 'End':
        this.focusLastItem(items)
        break
    }
  }

  onSearchInput(event: Event) {
    this.searchTerm.set((event.target as HTMLInputElement).value)
    this.focusedIndex.set(-1)
  }

  // Keep the container's space-to-select shortcut away from the search input so
  // spaces can still be typed; other keys bubble to the dropdown handler.
  onSearchInputKeydown(event: Event) {
    const { key } = event as KeyboardEvent
    if (key === ' ') {
      event.stopPropagation()
    }
  }

  toggle() {
    if (this.zDisabled()) {
      return
    }

    if (this.isOpen()) {
      this.close()
    } else {
      this.open()
    }
  }

  protected clearSelection(event: Event): void {
    event.stopPropagation()
    if (this.zDisabled()) {
      return
    }

    const value = this.zMultiple() ? [] : ''
    this.zValue.set(value)
    this.onChange(value)
    this.zSelectionChange.emit(value)
    this.close()
    this.focusButton()
  }

  selectItem(value: ZardSelectValue, label: string) {
    if (value === undefined || value === null || value === '') {
      console.warn('Attempted to select item with invalid value:', { value, label })
      return
    }

    this.zValue.update((selectedValues) => {
      if (this.zMultiple()) {
        const values = Array.isArray(selectedValues) ? selectedValues : selectedValues === '' ? [] : [selectedValues]
        return values.includes(value) ? values.filter((selectedValue) => selectedValue !== value) : [...values, value]
      }

      return value
    })
    this.onChange(this.zValue())
    this.zSelectionChange.emit(this.zValue())

    if (this.zMultiple()) {
      // in multiple mode it can happen that button changes size because of selection badges,
      // which requires overlay position to update
      this.updateOverlayPosition()
    } else {
      this.close()

      // Return focus to the button after selection
      setTimeout(() => {
        this.focusButton()
      }, 0)
    }
  }

  private navigateTo(element: ZardSelectItemComponent, index: number): void {
    this.focusedIndex.set(index)
    this.updateItemFocus(this.getSelectItems(true), index)
  }

  private updateOverlayPosition(): void {
    setTimeout(() => {
      this.overlayRef?.updatePosition()
    }, 0)
  }

  private provideLabelsForMultiselectMode(selectedValue: ZardSelectValue[]): string[] {
    const labelsToShowCount = selectedValue.length - this.zMaxLabelCount()
    const labels = []
    let index = 0
    for (const value of selectedValue) {
      const matchingItem = this.getMatchingItem(value)
      if (matchingItem) {
        labels.push(matchingItem.label())
        index++
      }
      if (labelsToShowCount && this.zMaxLabelCount() && index === this.zMaxLabelCount()) {
        labels.push(
          this.i18n.t('xp-ui:select.moreItemsSelected', {
            Default: labelsToShowCount > 1 ? '{{count}} more items selected' : '{{count}} more item selected',
            count: labelsToShowCount
          })
        )
        break
      }
    }
    return labels
  }

  private provideLabelForSingleSelectMode(selectedValue: ZardSelectValue): string[] {
    const manualLabel = this.zLabel()
    if (manualLabel) {
      return [manualLabel]
    }

    const matchingItem = this.getMatchingItem(selectedValue)
    if (matchingItem) {
      return [matchingItem.label()]
    }

    return selectedValue !== undefined && selectedValue !== null && selectedValue !== '' ? [String(selectedValue)] : []
  }

  private open() {
    if (this.isOpen()) {
      return
    }

    // Create overlay if it doesn't exist
    if (!this.overlayRef) {
      this.createOverlay()
    }

    if (!this.overlayRef) {
      return
    }

    const hostWidth = this.elementRef.nativeElement.offsetWidth || 0

    if (this.overlayRef.hasAttached()) {
      this.overlayRef.detach()
    }

    this.portal = new TemplatePortal(this.dropdownTemplate(), this.viewContainerRef)

    this.overlayRef.attach(this.portal)
    this.overlayRef.updateSize({ width: hostWidth })
    this.isOpen.set(true)
    this.updateFocusWhenNormalMode()

    this.determinePortalWidthOnOpen(hostWidth)
  }

  private setFocusOnOpen(): void {
    if (this.zSearchable()) {
      // keep keyboard focus in the search field while filtering
      this.searchInput()?.nativeElement.focus()
    } else {
      this.focusDropdown()
    }
    this.focusSelectedItem()
  }

  private close() {
    if (this.overlayRef?.hasAttached()) {
      this.overlayRef.detach()
    }
    this.isOpen.set(false)
    this.focusedIndex.set(-1)
    this.searchTerm.set('')
    this.onTouched()
    this.updateFocusWhenNormalMode()
  }

  private updateFocusWhenNormalMode(): void {
    if (!this.isCompact()) {
      this.isFocus.set(!this.isOpen())
    }
  }

  private getMatchingItem(value: ZardSelectValue): ZardSelectItemComponent | undefined {
    return this.selectItems()?.find((item) => item.zValue() === value)
  }

  private determinePortalWidthOnOpen(portalWidth: number): void {
    runInInjectionContext(this.injector, () => {
      afterNextRender(() => {
        if (!this.overlayRef || !this.overlayRef.hasAttached()) {
          return
        }

        const overlayPaneElement = this.overlayRef.overlayElement
        const textElements = Array.from(
          overlayPaneElement.querySelectorAll<HTMLElement>(
            'z-select-item > span.truncate, [z-select-item] > span.truncate'
          )
        )
        let isOverflow = false
        for (const textElement of textElements) {
          if (textElement.scrollWidth > textElement.clientWidth + 1) {
            isOverflow = true
            break
          }
        }

        if (!isOverflow) {
          this.setFocusOnOpen()
          return
        }

        const selectItems = this.selectItems()
        let itemMaxWidth = 0
        for (const item of selectItems) {
          itemMaxWidth = Math.max(itemMaxWidth, item.elementRef.nativeElement.scrollWidth)
        }

        const [selectItem] = selectItems
        if (isOverflow && selectItem) {
          const elementStyles = getComputedStyle(selectItem.elementRef.nativeElement)
          const leftPadding = Number.parseFloat(elementStyles.getPropertyValue('padding-left')) || 0
          const rightPadding = Number.parseFloat(elementStyles.getPropertyValue('padding-right')) || 0
          itemMaxWidth += leftPadding + rightPadding
        }

        itemMaxWidth = Math.max(itemMaxWidth, portalWidth)
        this.overlayRef.updateSize({ width: itemMaxWidth })
        this.overlayRef.updatePosition()

        this.setFocusOnOpen()
      })
    })
  }

  private createOverlay() {
    if (this.overlayRef) {
      return
    } // Already created

    if (isPlatformBrowser(this.platformId)) {
      try {
        const positionStrategy = this.overlayPositionBuilder
          .flexibleConnectedTo(this.elementRef)
          .withPositions([
            {
              originX: 'center',
              originY: 'bottom',
              overlayX: 'center',
              overlayY: 'top',
              offsetY: 4
            },
            {
              originX: 'center',
              originY: 'top',
              overlayX: 'center',
              overlayY: 'bottom',
              offsetY: -4
            }
          ])
          .withPush(false)

        const elementWidth = this.elementRef.nativeElement.offsetWidth || 200

        this.overlayRef = this.overlay.create({
          positionStrategy,
          hasBackdrop: false,
          scrollStrategy: this.overlay.scrollStrategies.reposition(),
          width: elementWidth,
          maxHeight: 384 // max-h-96 equivalent
        })
        this.overlayRef
          .outsidePointerEvents()
          .pipe(
            filter((event) => {
              const target = event.target
              if (!(target instanceof Node)) {
                return true
              }

              return (
                !this.elementRef.nativeElement.contains(target) && !this.overlayRef?.overlayElement.contains(target)
              )
            }),
            takeUntilDestroyed(this.destroyRef)
          )
          .subscribe(() => {
            this.isFocus.set(false)
            this.close()
          })
      } catch (error) {
        console.error('Error creating overlay:', error)
      }
    }
  }

  private destroyOverlay() {
    if (this.overlayRef) {
      this.overlayRef.dispose()
      this.overlayRef = undefined
    }
  }

  private getSelectItems(ignoreFilter = false): HTMLElement[] {
    if (!this.overlayRef?.hasAttached()) {
      return []
    }
    const dropdownElement = this.overlayRef.overlayElement
    return Array.from(dropdownElement.querySelectorAll<HTMLElement>('z-select-item, [z-select-item]')).filter(
      (item) => ignoreFilter || (item.dataset['disabled'] === undefined && item.dataset['hidden'] === undefined)
    )
  }

  private navigateItems(direction: number, items: HTMLElement[]) {
    if (items.length === 0) {
      return
    }

    const currentIndex = this.focusedIndex()
    let nextIndex = currentIndex + direction

    if (nextIndex < 0) {
      nextIndex = items.length - 1
    } else if (nextIndex >= items.length) {
      nextIndex = 0
    }

    this.focusedIndex.set(nextIndex)
    this.updateItemFocus(items, nextIndex)
  }

  private selectFocusedItem(items: HTMLElement[]) {
    const currentIndex = this.focusedIndex()
    if (currentIndex >= 0 && currentIndex < items.length) {
      const item = items[currentIndex]
      const value = item.getAttribute('value')
      const label = item.textContent?.trim() ?? ''

      if (value === null || value === undefined) {
        console.warn('No value attribute found on selected item:', item)
        return
      }

      this.selectItem(value, label)
    }
  }

  private focusFirstItem(items: HTMLElement[]) {
    if (items.length > 0) {
      this.focusedIndex.set(0)
      this.updateItemFocus(items, 0)
    }
  }

  private focusLastItem(items: HTMLElement[]) {
    if (items.length > 0) {
      const lastIndex = items.length - 1
      this.focusedIndex.set(lastIndex)
      this.updateItemFocus(items, lastIndex)
    }
  }

  private updateItemFocus(items: HTMLElement[], focusedIndex: number) {
    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      if (index === focusedIndex) {
        // in searchable mode focus stays in the search input; only highlight the item
        if (!this.zSearchable()) {
          item.focus()
        }
        item.setAttribute('aria-selected', 'true')
        item.setAttribute('data-selected', 'true')
      } else {
        item.removeAttribute('aria-selected')
        item.removeAttribute('data-selected')
      }
    }
  }

  private focusDropdown() {
    if (this.overlayRef?.hasAttached()) {
      const dropdownElement = this.overlayRef.overlayElement.querySelector('[role="listbox"]') as HTMLElement
      if (dropdownElement) {
        dropdownElement.focus()
      }
    }
  }

  private focusButton() {
    const button = this.elementRef.nativeElement.querySelector('button')
    if (button) {
      button.focus()
    }
  }

  private focusSelectedItem() {
    const items = this.getSelectItems()
    if (items.length === 0) {
      return
    }

    // Find the index of the currently selected item
    let selectedValue
    const currentValue = this.zValue()
    if (Array.isArray(currentValue) && currentValue.length) {
      ;[selectedValue] = currentValue
    } else {
      selectedValue = currentValue
    }

    let selectedIndex = items.findIndex((item) => item.getAttribute('value') === String(selectedValue))

    // If no item is selected, focus the first item
    if (selectedIndex === -1) {
      selectedIndex = 0
    }

    this.focusedIndex.set(selectedIndex)
    this.updateItemFocus(items, selectedIndex)
  }

  // ControlValueAccessor implementation
  writeValue(value: ZardSelectValue | ZardSelectValue[] | null): void {
    if (this.zMultiple() && Array.isArray(value)) {
      this.zValue.set(value)
    } else {
      this.zValue.set(value ?? '')
    }
  }

  registerOnChange(fn: (value: ZardSelectValue | ZardSelectValue[]) => void): void {
    this.onChange = fn
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn
  }

  setDisabledState(): void {
    // The disabled state is handled by the disabled input
  }
}
