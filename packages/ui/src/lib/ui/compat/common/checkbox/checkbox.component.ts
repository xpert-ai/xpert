import { ZardIconComponent } from '../../../../components/icon'
import { booleanAttribute, Component, inject, input } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { XpDensityDirective } from '../../core'
import { NgxControlValueAccessor } from 'ngxtension/control-value-accessor'

let checkboxId = 0

@Component({
  standalone: true,
  imports: [FormsModule, ZardIconComponent],
  selector: 'xp-checkbox',
  templateUrl: 'checkbox.component.html',
  styleUrls: ['checkbox.component.scss'],
  hostDirectives: [
    {
      directive: XpDensityDirective,
      inputs: ['small', 'large']
    },
    NgxControlValueAccessor
  ]
})
export class XpCheckboxComponent {
  id = checkboxId++

  readonly cva = inject(NgxControlValueAccessor)

  // Inputs
  readonly label = input<string>()
  readonly indeterminate = input<boolean>(false)
  readonly disabled = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  readonly value$ = this.cva.value$

  toggle() {
    this.value$.update((state) => !state)
  }
}
