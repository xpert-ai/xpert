import { Dialog, DialogModule } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model } from '@angular/core'
import { FormBuilder, FormsModule, ReactiveFormsModule } from '@angular/forms'
import {
  ZardIconComponent,
  routeAnimations,
  XpDensityDirective,
  XpI18nPipe,
  ZardSwitchComponent,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'

import { TranslateModule } from '@ngx-translate/core'
import { IBuiltinTool, IXpertToolset, XpertToolsetService } from 'apps/cloud/src/app/@core'
import { XpertToolTestDialogComponent } from '../../tool-test'
import { XpertToolBuiltinParametersComponent } from '../parameters/parameters.component'

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    DialogModule,
    ...ZardTooltipImports,
    XpI18nPipe,
    XpDensityDirective,
    XpertToolBuiltinParametersComponent,
    ZardSwitchComponent
  ],
  selector: 'xpert-tool-builtin-tool',
  templateUrl: './tool.component.html',
  styleUrl: 'tool.component.scss',
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertToolBuiltinToolComponent {
  readonly toolsetService = inject(XpertToolsetService)
  readonly #formBuilder = inject(FormBuilder)
  readonly #dialog = inject(Dialog)
  readonly #cdr = inject(ChangeDetectorRef)
  readonly i18n = new XpI18nPipe()

  readonly toolset = input<IXpertToolset>()
  readonly tool = input<IBuiltinTool>()
  readonly disabled = input<boolean>(false)
  readonly enabled = model<boolean>()

  readonly expand = model<boolean>(false)

  toggleExpand() {
    if (!this.disabled()) {
      this.expand.update((state) => !state)
    }
  }

  openToolTest(tool: Partial<IBuiltinTool>) {
    if (this.disabled()) {
      return
    }
    this.#dialog
      .open(XpertToolTestDialogComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          tool: {
            name: tool.identity.name,
            description: this.i18n.transform(tool.description.human),
            schema: tool.schema || tool,
            toolsetId: this.toolset()?.id,
            toolset: this.toolset()
          }
        }
      })
      .closed.subscribe({
        next: (result) => {
          //
        }
      })
  }
}
