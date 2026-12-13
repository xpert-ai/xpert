import { afterNextRender, effect, untracked } from '@angular/core'
import type { XpertWorkspaceHomeComponent } from './home/home.component'
import type { ResourceSection } from './workspace-labels'

// Navigation info lives for a single transition. A reload, bookmark or Back must not reopen a dialog.
export class WorkspaceLaunch {
  constructor(
    readonly workspaceId: string,
    readonly section: ResourceSection,
    readonly action: 'new' | 'open' | 'import',
    readonly id?: string
  ) {}
}

export function onWorkspaceLaunch<T extends { id?: string }>(
  home: XpertWorkspaceHomeComponent,
  section: ResourceSection,
  actions: { create?: () => void; importFile?: () => void; items?: () => T[]; open?: (row: T) => void }
) {
  const launch = home.router?.getCurrentNavigation?.()?.extras.info
  if (!(launch instanceof WorkspaceLaunch) || launch.section !== section) return
  const allowed = () => home.workspace()?.id === launch.workspaceId && home.canWriteWorkspace()
  if (launch.action === 'open') {
    const selection = effect(() => {
      if (!allowed()) return
      const target = actions.items?.()?.find((item) => item.id === launch.id)
      if (!target) return
      selection.destroy()
      untracked(() => actions.open?.(target))
    })
  } else {
    afterNextRender(() => {
      if (!allowed()) return
      if (launch.action === 'import') actions.importFile?.()
      else actions.create?.()
    })
  }
}
