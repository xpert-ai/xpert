import { Dialog } from '@angular/cdk/dialog'
import { DestroyRef, inject } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { TranslateService } from '@ngx-translate/core'
import { AIPermissionsEnum, type WorkbenchAssistantProjectOpenRequest } from '@xpert-ai/contracts'
import { firstValueFrom, map } from 'rxjs'
import { getErrorMessage, injectToastr, Store } from '../../@core'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
import { ApplicationProjectDialogComponent } from '../project/application-project-dialog.component'
import { type ApplicationProjectPreview, XpertProjectApiService } from '../project/project-api.service'

export function injectProjectCreatePermission() {
  const store = inject(Store)
  // Existing Project membership grants collaboration, not permission to create another Project.
  return toSignal(
    store.userRolePermissions$.pipe(map(() => store.hasPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE))),
    { initialValue: false }
  )
}

function sameApplicationAssistants(preview: ApplicationProjectPreview, fresh: ApplicationProjectPreview) {
  const ids = new Set(fresh.assistants.map((assistant) => assistant.id))
  return (
    fresh.projectType.applicationKey === preview.projectType.applicationKey &&
    fresh.projectType.projectTypeKey === preview.projectType.projectTypeKey &&
    ids.size === preview.assistants.length &&
    preview.assistants.every((assistant) => ids.has(assistant.id))
  )
}

export function injectApplicationProjectCommand(host: {
  assistant: () => string | null
  enabled: () => boolean
  route: () => string
  open: (request: WorkbenchAssistantProjectOpenRequest) => Promise<boolean | void>
}) {
  const registry = inject(ViewClientCommandRegistry)
  const api = inject(XpertProjectApiService)
  const dialog = inject(Dialog)
  const store = inject(Store)
  const destroy = inject(DestroyRef)
  const translate = inject(TranslateService)
  const toastr = injectToastr()
  let pending = false

  const unregister = registry.register('workbench.project.create_from_app', async (_, context) => {
    const id = host.assistant()
    const route = host.route()
    const organization = store.organizationId
    const current = () =>
      !destroy.destroyed &&
      host.enabled() &&
      host.assistant() === id &&
      host.route() === route &&
      store.organizationId === organization
    if (!id || !organization || context.hostType !== 'agent' || context.hostId !== id || !current()) {
      return { success: false, code: 'forbidden' }
    }
    if (pending) return { success: false, code: 'busy' }
    pending = true
    try {
      const data = await firstValueFrom(api.applicationAssistants(id))
      if (!current() || !data.assistants.some((item) => item.id === id)) {
        pending = false
        return { success: false, code: 'context_changed' }
      }
      const ref = dialog.open<string>(ApplicationProjectDialogComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog'
      })
      const cleanup = destroy.onDestroy(() => ref.close())
      const finish = async () => {
        try {
          const name = await firstValueFrom(ref.closed)
          if (!name || destroy.destroyed) return
          const fresh = current() ? await firstValueFrom(api.applicationAssistants(id)) : null
          if (destroy.destroyed) return
          if (!fresh || !current() || !sameApplicationAssistants(data, fresh)) {
            toastr.error(translate.instant('XP.XProject.ApplicationProjectChanged'))
            return
          }
          const xpertIds = data.assistants.map((assistant) => assistant.id)
          const project = await firstValueFrom(api.create({ name, projectType: data.projectType, xpertIds }))
          if (!current()) return
          const opened = await host
            .open({ projectId: project.id, view: { viewKey: context.viewKey } })
            .catch(() => false)
          if (opened === false && !destroy.destroyed)
            toastr.error(translate.instant('XP.XProject.ApplicationProjectOpenFailed'))
        } catch (error) {
          if (!destroy.destroyed)
            toastr.error(getErrorMessage(error) || translate.instant('XP.XProject.ApplicationProjectCreateFailed'))
        } finally {
          cleanup()
          pending = false
        }
      }
      // Acknowledge opening immediately. Human input may outlive the remote request.
      void finish()
      return { success: true, status: 'opened' }
    } catch (error) {
      pending = false
      return { success: false, code: 'unavailable', message: getErrorMessage(error) }
    }
  })
  destroy.onDestroy(unregister)
}
