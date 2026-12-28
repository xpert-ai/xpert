import { Component, DestroyRef, computed, inject, input } from '@angular/core'
import { Dialog } from '@angular/cdk/dialog'
import { z } from 'zod'
import { PluginFileEditorComponent } from '../../@shared/files/plugin-file-editor.component'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
import { toSignal } from '@angular/core/rxjs-interop'
import { map } from 'rxjs'
import { Store } from '../../@core'
import { ExtensionHostOutletComponent } from '../../@shared/view-extension/extension-host-outlet.component'
import { XpertProjectFacade } from './project.facade'
import { ProjectAccessContext } from './project-access'

@Component({
  standalone: true,
  selector: 'xp-project-files',
  imports: [ExtensionHostOutletComponent],
  providers: [ViewClientCommandRegistry],
  host: { class: 'block h-full min-h-0' },
  template: `@if (facade.project()?.id; as projectId) {
    @if (permitted()) {
      <xp-extension-host-outlet
        hostType="project"
        [hostId]="projectId"
        [active]="active()"
        [runtimeUserId]="readOnly() ? null : userId()"
        [isolatedOrigin]="readOnly()"
        slot="project.files"
        [viewKey]="viewKey"
        [fillAvailableHeight]="true"
        mode="single-view"
      />
    }
  }`
})
export class XpertProjectFilesComponent {
  readonly readOnly = input(false)
  readonly active = input(true)
  readonly facade = inject(XpertProjectFacade)
  readonly access = inject(ProjectAccessContext)
  readonly viewKey = 'platform.workspace-files__files'
  readonly userId = toSignal(inject(Store).user$.pipe(map((user) => user?.id ?? null)), { initialValue: null })
  readonly permitted = computed(() => this.access.canOpen('files', this.facade.projectAccess()))
  constructor() {
    const dialog = inject(Dialog)
    const unregister = inject(ViewClientCommandRegistry).register('workspace.files.editor.open', (payload, context) => {
      const input = z
        .object({ path: z.string().min(1).max(2000) })
        .strict()
        .safeParse(payload)
      const projectId = this.facade.project()?.id
      if (
        this.readOnly() ||
        !this.active() ||
        !input.success ||
        !projectId ||
        context.hostType !== 'project' ||
        context.hostId !== projectId ||
        context.viewKey !== this.viewKey
      )
        return { success: false, code: 'invalid_context' }
      dialog.open(PluginFileEditorComponent, {
        data: { projectId, path: input.data.path },
        width: '96vw',
        height: '94vh',
        maxWidth: 'none',
        disableClose: true,
        closeOnNavigation: false
      })
      return { success: true }
    })
    inject(DestroyRef).onDestroy(unregister)
  }
}
