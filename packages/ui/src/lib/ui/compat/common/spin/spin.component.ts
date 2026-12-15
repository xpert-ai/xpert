import { ZardIconComponent } from '../../../../components/icon'
import { Component } from '@angular/core'
import { XpDensityDirective } from '../../core'

@Component({
  standalone: true,
  imports: [ZardIconComponent],
  selector: 'xp-spin',
  templateUrl: 'spin.component.html',
  styleUrls: ['spin.component.scss'],
  hostDirectives: [
    {
      directive: XpDensityDirective,
      inputs: ['small', 'large']
    }
  ]
})
export class XpSpinComponent {}
