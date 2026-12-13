import { Dialog } from '@angular/cdk/dialog'
import { inject, type Signal } from '@angular/core'
import { Router } from '@angular/router'
import { IXpertWorkspace, XpertWorkspaceService } from '../../../../@core'

export function injectWorkspaceSettings(current: Signal<IXpertWorkspace | null | undefined>) {
  const dialog = inject(Dialog)
  const service = inject(XpertWorkspaceService)
  const router = inject(Router)
  return async (tab: 'general' | 'members' = 'general') => {
    const workspace = current()
    if (!workspace || !service.canManage(workspace)) return
    const { XpertWorkspaceSettingsComponent } = await import('./settings.component')
    if (workspace !== current() || !service.canManage(workspace)) return
    dialog
      .open(XpertWorkspaceSettingsComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: { id: workspace.id, tab }
      })
      .closed.subscribe((event) => {
        service.refresh()
        if ((event === 'deleted' || event === 'archived') && router.url.startsWith('/xpert/w/' + workspace.id)) {
          void router.navigate(['/xpert/w'])
        }
      })
  }
}
