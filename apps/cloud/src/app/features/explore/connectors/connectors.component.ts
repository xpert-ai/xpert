import { ChangeDetectionStrategy, Component, computed, input, output, viewChild } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import type { IXpertWorkspace } from '@cloud/app/@core'
import { injectLanguage } from '@cloud/app/@core/providers/translate'
import { ConnectorCatalogComponent } from '@cloud/app/@shared/connectors/connector-catalog.component'
import { ConnectorToolsComponent } from '@cloud/app/@shared/connectors/connector-tools.component'
import { ZardButtonComponent, ZardIconComponent } from '@xpert-ai/headless-ui'
import { ExploreResourceListComponent } from '../directory/resource-list.component'
import type { ResourceRow } from '../directory/resources'
import { connectorResource } from './connector-resource'

@Component({
  selector: 'xp-explore-connectors',
  standalone: true,
  imports: [
    TranslateModule,
    ConnectorCatalogComponent,
    ConnectorToolsComponent,
    ExploreResourceListComponent,
    ZardButtonComponent,
    ZardIconComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './connectors.component.html'
})
export class ExploreConnectorsComponent {
  readonly workspace = input.required<IXpertWorkspace>()
  readonly search = input('')
  readonly clearSearch = output<void>()
  readonly #language = injectLanguage()
  readonly catalog = viewChild(ConnectorCatalogComponent)
  readonly rows = computed(() => {
    const catalog = this.catalog()
    if (!catalog) return []
    return catalog.filteredDefinitions().map((definition): ResourceRow => {
      const binding = catalog.bindingFor(definition)
      const details = () => catalog.openConnectorDialog(definition)
      const configurable =
        catalog.canManageWorkspace() &&
        !definition.unavailable &&
        binding?.status !== 'active' &&
        binding?.status !== 'pending'
      return {
        ...connectorResource(definition, this.#language()),
        status: { label: catalog.statusLabelFor(binding).key, dotClass: catalog.statusDotClass(binding) },
        action: configurable ? 'XP.Xpert.ConnectorConnect' : 'XP.Explore.Directory.Details',
        details,
        run: details
      }
    })
  })
}
