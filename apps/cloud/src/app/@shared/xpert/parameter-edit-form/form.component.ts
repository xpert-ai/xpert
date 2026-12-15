import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop'
import { CdkListboxModule } from '@angular/cdk/listbox'
import { ConnectedPosition, OverlayModule } from '@angular/cdk/overlay'

import { Component, computed, inject, signal } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ZardIconComponent, ZardInputDirective, ZardSwitchComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'
import { XpDensityDirective } from '@xpert-ai/headless-ui'
import { DisplayBehaviour } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { NgxControlValueAccessor } from 'ngxtension/control-value-accessor'
import { TXpertParameter, XpertParameterTypeEnum } from '../../../@core'
import { XpertParameterMenuItemComponent } from '../parameter-menu/menu-item.component'
import { XpertParameterIconComponent } from '../parameter-icon/icon.component'

@Component({
  standalone: true,
  selector: 'xpert-parameter-form',
  templateUrl: './form.component.html',
  styleUrl: 'form.component.scss',
  imports: [
    ZardIconComponent,
    TranslateModule,
    FormsModule,
    ReactiveFormsModule,
    CdkListboxModule,
    OverlayModule,
    DragDropModule,
    ...ZardTooltipImports,
    ZardInputDirective,
    XpDensityDirective,
    XpertParameterMenuItemComponent,
    XpertParameterIconComponent,
    ZardSwitchComponent
  ],

  hostDirectives: [NgxControlValueAccessor]
})
export class XpertParameterFormComponent {
  eXpertParameterTypeEnum = XpertParameterTypeEnum
  eDisplayBehaviour = DisplayBehaviour

  protected cva = inject<NgxControlValueAccessor<TXpertParameter | null>>(NgxControlValueAccessor)

  readonly type = computed(() => this.cva.value$()?.type)
  readonly name = computed(() => this.cva.value$()?.name)
  readonly title = computed(() => this.cva.value$()?.title)
  readonly description = computed(() => this.cva.value$()?.description)
  readonly optional = computed(() => this.cva.value$()?.optional)
  readonly options = computed(() => this.cva.value$()?.options)
  readonly maximum = computed(() => this.cva.value$()?.maximum)
  readonly item = computed(() => this.cva.value$()?.item ?? [])
  readonly itemKeys = computed(() => Object.keys(this.item()))
  readonly parameterTypeMenuOpen = signal(false)
  readonly itemParameterMenuIndex = signal<number | null>(null)
  readonly parameterTypeMenuPositions: ConnectedPosition[] = [
    {
      originX: 'end',
      originY: 'bottom',
      overlayX: 'end',
      overlayY: 'top',
      offsetY: 4
    },
    {
      originX: 'end',
      originY: 'top',
      overlayX: 'end',
      overlayY: 'bottom',
      offsetY: -4
    }
  ]
  readonly itemParameterMenuPositions: ConnectedPosition[] = [
    {
      originX: 'end',
      originY: 'top',
      overlayX: 'end',
      overlayY: 'top',
      offsetX: -8
    },
    {
      originX: 'end',
      originY: 'bottom',
      overlayX: 'end',
      overlayY: 'top',
      offsetY: 4
    },
    {
      originX: 'start',
      originY: 'top',
      overlayX: 'start',
      overlayY: 'top',
      offsetX: 8
    }
  ]

  updateParameter(name: keyof TXpertParameter, value: unknown) {
    this.cva.value$.update((state) => ({ ...(state ?? {}), [name]: value }) as TXpertParameter)
  }

  /**
   * Validates and limits the maximum length input to 256.
   * Fixes #328: No validation for the maximum length of numeric type agent parameters.
   */
  onMaximumInput(event: Event) {
    const input = event.target as HTMLInputElement
    const numValue = Number(input.value)
    if (!isNaN(numValue) && numValue > 256) {
      input.value = '256'
      this.updateParameter('maximum', 256)
    }
  }

  drop(event: CdkDragDrop<string, string>) {
    const options = Array.from(this.options() ?? [])
    moveItemInArray(options, event.previousIndex, event.currentIndex)
    this.updateParameter('options', options)
  }

  addOption() {
    const options = Array.from(this.options() ?? [])
    this.updateParameter('options', [...options, ''])
  }

  setOption(j: number, value: string) {
    this.options()[j] = value
    this.updateParameter('options', [...this.options()])
  }

  deleteOption(j: number) {
    const options = Array.from(this.options() ?? [])
    options.splice(j)
    this.updateParameter('options', options)
  }

  addParameter(param: Partial<TXpertParameter>) {
    const item = Array.from(this.item())
    item.push(param as TXpertParameter)
    this.updateParameter('item', item)
  }

  addItemParameter(param: Partial<TXpertParameter>) {
    this.addParameter(param)
    this.parameterTypeMenuOpen.set(false)
  }

  toggleItemParameterMenu(index: number) {
    this.parameterTypeMenuOpen.set(false)
    this.itemParameterMenuIndex.update((state) => (state === index ? null : index))
  }

  closeItemParameterMenu() {
    this.itemParameterMenuIndex.set(null)
  }

  updateItem(index: number, value: TXpertParameter) {
    this.cva.value$.update((state) => {
      const item = state.item ?? []
      item[index] = value
      return {
        ...(state ?? {}),
        item: [...item]
      } as TXpertParameter
    })
  }

  updateArrayParameter(index: number, name: string, value: unknown) {
    this.cva.value$.update((state) => {
      const item = state.item ?? []
      item[index] = {
        ...item[index],
        [name]: value
      }
      return {
        ...(state ?? {}),
        item: [...item]
      } as TXpertParameter
    })
  }

  deleteArrayParameter(index: number) {
    this.cva.value$.update((state) => {
      const item = state.item ?? []
      item.slice(index, 1)
      return {
        ...(state ?? {}),
        item: [...item]
      } as TXpertParameter
    })
  }
}
