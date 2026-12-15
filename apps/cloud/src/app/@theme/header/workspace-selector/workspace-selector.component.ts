import { CdkMenuModule } from '@angular/cdk/menu'

import { Component, inject, model, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import { injectWorkspace } from '@cloud/app/@core/state'
import { ZardIconComponent, OverlayAnimation1 } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { map, tap } from 'rxjs/operators'
import { injectUser, IXpertWorkspace, OrderTypeEnum, Store, XpertWorkspaceService } from '../../../@core'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'
@Component({
  standalone: true,
  selector: 'xp-workspace-selector',
  templateUrl: 'workspace-selector.component.html',
  styleUrl: 'workspace-selector.component.scss',
  host: {
    class: 'xp-workspace-selector'
  },
  imports: [ZardIconComponent, FormsModule, CdkMenuModule, TranslateModule, ...ZardTooltipImports],
  animations: [OverlayAnimation1]
})
export class WorkspaceSelectorComponent {
  private readonly store = inject(Store)
  readonly workspaceService = inject(XpertWorkspaceService)
  readonly router = inject(Router)

  readonly selectedWorkspace = injectWorkspace()
  readonly me = injectUser()

  readonly loading = signal(true)
  readonly workspaces = toSignal(
    this.workspaceService.getAllMy({ order: { updatedAt: OrderTypeEnum.DESC } }, { purpose: 'authoring' }).pipe(
      map(({ items }) => items),
      tap(() => this.loading.set(false))
    ),
    { initialValue: null }
  )
  readonly selectedWorkspaces = model<string[]>([])

  selectWorkspace(ws: IXpertWorkspace) {
    this.store.setWorkspace(ws)
    this.router.navigate(['/xpert/w/', ws.id])
  }

  routeWorkspace(ws: IXpertWorkspace) {
    if (!ws || !ws.id) return
    this.router.navigate(['/xpert/w/', ws.id])
  }
}
