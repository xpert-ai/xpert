import { computed, DestroyRef, inject } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  AGENT_WORKBENCH_SLOT,
  AIPermissionsEnum,
  GENERAL_PROJECT_TYPE,
  WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND,
  type WorkbenchAssistantProjectOpenRequest,
  type XpertViewRuntimeScopeInput
} from '@xpert-ai/contracts'
import { firstValueFrom, map } from 'rxjs'
import { Store, ViewExtensionApiService } from '../../@core'
import { createHostProjectHandler } from '../../../../../../libs/utils/chat-project-creation'
import { XpertProjectApiService } from '../project/project-api.service'

export function injectProjectCreatePermission() {
  const store = inject(Store)
  // Existing Project membership grants collaboration, not permission to create another Project.
  return toSignal(
    store.userRolePermissions$.pipe(map(() => store.hasPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE))),
    { initialValue: false }
  )
}

export function injectHostCreation(host: {
  assistant: () => string | null
  enabled: () => boolean
  route: () => string
  scope: () => XpertViewRuntimeScopeInput
  open: (request: WorkbenchAssistantProjectOpenRequest) => Promise<boolean | void>
}) {
  const api = inject(XpertProjectApiService)
  const views = inject(ViewExtensionApiService)
  const store = inject(Store)
  const destroy = inject(DestroyRef)
  return computed(() => {
    const id = host.assistant()
    if (!id || !host.enabled()) return undefined
    const organization = store.organizationId
    const route = host.route()
    const current = () =>
      !destroy.destroyed &&
      !!organization &&
      store.organizationId === organization &&
      host.assistant() === id &&
      host.route() === route &&
      host.enabled()
    async function allowed(view: { viewKey: string; projectId: string | null }) {
      const runtimeScope = host.scope()
      if ((runtimeScope.projectId ?? null) !== view.projectId || !id || !current()) return false
      const manifests = await firstValueFrom(views.getSlotViews('agent', id, AGENT_WORKBENCH_SLOT, { runtimeScope }))
      return (
        current() &&
        manifests.some(
          (item) =>
            item.key === view.viewKey &&
            item.visible !== false &&
            item.clientCommands?.some((command) => command.key === WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND)
        )
      )
    }
    return createHostProjectHandler((assistantId) => ({
      current: () => id === assistantId && current(),
      types: () => firstValueFrom(api.types(id)),
      async preview(view) {
        if (view && !(await allowed(view))) return { success: false, code: 'forbidden' }
        return firstValueFrom(api.applicationAssistants(id))
      },
      async create({ name, projectType, kind, xpertIds, view }) {
        if (view && !(await allowed(view))) return { success: false, code: 'forbidden' }
        if (kind === 'general' && projectType.applicationKey !== GENERAL_PROJECT_TYPE.applicationKey)
          return { success: false, code: 'forbidden' }
        const project = await firstValueFrom(
          kind === 'application'
            ? api.createFromApplication({ xpertId: id, name, projectType, xpertIds })
            : api.create({ name, projectType, xpertIds: [id] })
        )
        if (!project.id?.trim()) throw new Error('Missing created project ID')
        return { id: project.id }
      },
      open: (view, projectId) => host.open({ projectId, view: { viewKey: view.viewKey } })
    }))
  })
}

type ChatProjectCreationSignal = ReturnType<typeof injectHostCreation>
export type ChatProjectCreation = NonNullable<ReturnType<ChatProjectCreationSignal>>
