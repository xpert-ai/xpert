import { Dialog } from '@angular/cdk/dialog'
import { computed, DestroyRef, inject } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { TranslateService } from '@ngx-translate/core'
import {
  AIPermissionsEnum,
  GENERAL_PROJECT_TYPE,
  WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND,
  type XpertProjectTypeRef,
  type WorkbenchAssistantProjectOpenRequest
} from '@xpert-ai/contracts'
import { firstValueFrom, map } from 'rxjs'
import { getErrorMessage, injectToastr, Store } from '../../@core'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
import { ApplicationProjectDialogComponent } from '../project/application-project-dialog.component'
import { XpertProjectApiService } from '../project/project-api.service'

export function injectProjectCreatePermission() {
  const store = inject(Store)
  // Existing Project membership grants collaboration, not permission to create another Project.
  return toSignal(
    store.userRolePermissions$.pipe(map(() => store.hasPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE))),
    { initialValue: false }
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

  const unregister = registry.register(WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND, async (_, context) => {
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
          if (!current()) {
            toastr.error(translate.instant('XP.XProject.ApplicationProjectChanged'))
            return
          }
          const project = await firstValueFrom(api.createFromApplication({ xpertId: id, name }))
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

  // The trusted composer already collected the name. Views still go through the dialog above.
  return computed(() => {
    const id = host.assistant()
    if (!id || !host.enabled()) return undefined
    const organization = store.organizationId
    const route = host.route()
    const check = (requested: string) => {
      if (
        destroy.destroyed ||
        !organization ||
        organization !== store.organizationId ||
        requested !== id ||
        id !== host.assistant() ||
        route !== host.route() ||
        !host.enabled()
      )
        throw new Error('Project creation context changed')
    }
    return {
      async listTypes({ assistantId }: { assistantId: string }) {
        check(assistantId)
        const catalog = await firstValueFrom(api.types(id))
        check(assistantId)
        return catalog
      },
      async create(request: {
        assistantId: string
        kind: 'general' | 'application'
        projectType: XpertProjectTypeRef
        name: string
      }) {
        check(request.assistantId)
        const name = request.name.trim()
        const { applicationKey, projectTypeKey } = request.projectType
        const projectType = { applicationKey, projectTypeKey }
        if (
          !name ||
          pending ||
          !projectTypeKey ||
          !applicationKey ||
          (request.kind !== 'application' &&
            (request.kind !== 'general' || applicationKey !== GENERAL_PROJECT_TYPE.applicationKey))
        )
          throw new Error('Invalid project creation request')
        pending = true
        try {
          const project = await firstValueFrom(
            request.kind === 'application'
              ? api.createFromApplication({ xpertId: id, name, projectType })
              : api.create({ name, projectType, xpertIds: [id] })
          )
          check(request.assistantId)
          return { id: project.id }
        } finally {
          pending = false
        }
      }
    }
  })
}

type ChatProjectCreationSignal = ReturnType<typeof injectApplicationProjectCommand>
export type ChatProjectCreation = NonNullable<ReturnType<ChatProjectCreationSignal>>
