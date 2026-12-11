import { Dialog } from '@angular/cdk/dialog'
import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop'

import { Component, computed, effect, inject, input } from '@angular/core'
import { FormsModule } from '@angular/forms'
import {
  ZardIconComponent,
  XpDensityDirective,
  XpI18nPipe,
  ZardSwitchComponent,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { IXpertTool, IXpertToolset } from '@cloud/app/@core/types'
import { XpertToolNameInputComponent } from '@cloud/app/@shared/xpert'
import { NgxControlValueAccessor } from 'ngxtension/control-value-accessor'
import { MCPToolTestDialogComponent } from '../tool-test'

/**
 *
 */
@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    FormsModule,
    TranslateModule,
    DragDropModule,
    ...ZardTooltipImports,
    XpDensityDirective,
    XpertToolNameInputComponent,
    ZardSwitchComponent
  ],
  selector: 'mcp-config-tools',
  templateUrl: 'tools.component.html',
  styleUrls: ['tools.component.scss'],
  hostDirectives: [NgxControlValueAccessor]
})
export class MCPToolsComponent {
  protected cva = inject<NgxControlValueAccessor<IXpertTool[]>>(NgxControlValueAccessor)
  readonly i18n = new XpI18nPipe()
  readonly #dialog = inject(Dialog)

  // Inputs
  readonly toolset = input<Partial<IXpertToolset>>()
  readonly disableToolDefault = input<boolean>()

  // States
  readonly tools = this.cva.value$

  constructor() {
    effect(() => {
      // console.log(this.tools())
    })
  }

  updateTool(index: number, name: string, value: unknown) {
    this.tools.update((tools) => {
      tools[index] = {
        ...tools[index],
        [name]: value
      }
      return [...tools]
    })
  }

  openToolTest(tool: Partial<IXpertTool>) {
    this.#dialog
      .open(MCPToolTestDialogComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          tool: {
            ...tool,
            toolset: this.toolset()
          }
        }
      })
      .closed.subscribe({
        next: (result) => {}
      })
  }

  remove(tool: IXpertTool) {
    this.tools.update((tools) => {
      return tools.filter((_) => _.name !== tool.name)
    })
  }

  drop(event: CdkDragDrop<string[]>) {
    if (event.previousContainer === event.container) {
      this.tools.update((tools) => {
        moveItemInArray(tools, event.previousIndex, event.currentIndex)
        return [...tools]
      })
    }
  }
}
