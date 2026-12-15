import { Component, computed, inject, viewChild } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { XpI18nPipe, ZardButtonComponent, ZardEmptyComponent, ZardIconComponent } from '@xpert-ai/headless-ui'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { ConnectorCatalogComponent } from '@cloud/app/@shared/connectors/connector-catalog.component'
import { ConnectorToolsComponent } from '@cloud/app/@shared/connectors/connector-tools.component'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { WorkspaceHeadingComponent } from '../workspace-heading.component'
import { workspaceText, sections } from '../workspace-labels'

@Component({
  selector: 'xpert-connectors',
  standalone: true,
  imports: [
    WorkspaceHeadingComponent,
    ConnectorCatalogComponent,
    ConnectorToolsComponent,
    ZardEmptyComponent,
    TranslateModule,
    XpI18nPipe,
    IconComponent,
    ZardButtonComponent,
    ZardIconComponent
  ],
  templateUrl: './workspace-connectors.component.html'
})
export class XpertConnectorsComponent {
  readonly home = inject(XpertWorkspaceHomeComponent)
  readonly catalog = viewChild.required(ConnectorCatalogComponent)
  readonly copy = workspaceText
  readonly sections = sections
  readonly skeletonCards = [0, 1, 2, 3]

  // Only honor a Desktop link for the exact organization and workspace it targets.
  readonly linkedProvider = computed(() => {
    const query = this.home.route.snapshot.queryParamMap
    const workspace = this.home.workspace()
    return workspace?.id &&
      query.get('workspaceId') === workspace.id &&
      query.get('organizationId') === workspace.organizationId
      ? query.get('provider')
      : null
  })
}
