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
import {
  ApplicationProjectDialogComponent,
  type ApplicationProjectSelection
} from '../project/application-project-dialog.component'
import { XpertProjectApiService, type ApplicationProjectPreview } from '../project/project-api.service'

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

  function selectTeam(data: ApplicationProjectPreview, entry: string, name?: string) {
    const ref = dialog.open<ApplicationProjectSelection>(ApplicationProjectDialogComponent, {
      data: { ...data, entry, name },
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog'
    })
    const cleanup = destroy.onDestroy(() => ref.close())
    return firstValueFrom(ref.closed).finally(cleanup)
  }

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
      const confirmation = selectTeam(data, id)
      const finish = async () => {
        try {
          const selection = await confirmation
          if (!selection || destroy.destroyed) return
          if (!current()) {
            toastr.error(translate.instant('XP.XProject.ApplicationProjectChanged'))
            return
          }
          const project = await firstValueFrom(
            api.createFromApplication({ xpertId: id, projectType: data.projectType, ...selection })
          )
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

  // The trusted composer already collected the name and type. Only ask for the team.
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
          let xpertIds = [id]
          if (request.kind === 'application') {
            const data = await firstValueFrom(api.applicationAssistants(id))
            check(request.assistantId)
            if (
              data.projectType.applicationKey !== applicationKey ||
              data.projectType.projectTypeKey !== projectTypeKey ||
              !data.assistants.some((item) => item.id === id)
            )
              throw new Error(translate.instant('XP.XProject.ApplicationProjectChanged'))
            if (data.assistants.length > 1) {
              const selection = await selectTeam(data, id, name)
              if (!selection) throw new DOMException('Cancelled', 'AbortError')
              check(request.assistantId)
              xpertIds = selection.xpertIds
            }
          }
          const project = await firstValueFrom(
            request.kind === 'application'
              ? api.createFromApplication({ xpertId: id, name, projectType, xpertIds })
              : api.create({ name, projectType, xpertIds })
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
