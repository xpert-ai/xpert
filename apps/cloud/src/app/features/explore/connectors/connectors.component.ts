import { ChangeDetectionStrategy, Component, input, output } from '@angular/core'
import type { IXpertWorkspace } from '@cloud/app/@core'
import { ConnectorCatalogHostComponent } from './connector-catalog-host.component'

@Component({
  selector: 'xp-explore-connectors',
  standalone: true,
  imports: [ConnectorCatalogHostComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './connectors.component.html'
})
export class ExploreConnectorsComponent {
  readonly workspace = input.required<IXpertWorkspace>()
  readonly search = input('')
  /**
   * Keeps the remote connector host mounted while allowing the Explore shell
   * to disable its command handlers when another tab is selected.
   */
  readonly active = input(true)
  readonly clearSearch = output<void>()
}
