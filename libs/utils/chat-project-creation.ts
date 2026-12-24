import type { XpertProjectTypeCatalog, XpertProjectTypeRef } from '@xpert-ai/contracts'

export interface ApplicationProjectTeam {
  assistants: { id: string; name: string; requires?: string[] }[]
  roles?: { key: string; title: string; xpertIds: string[] }[]
}

type Team = ApplicationProjectTeam & { projectType: XpertProjectTypeRef }
type View = { viewKey: string; projectId: string | null }
type Failure = {
  success: false
  code: 'forbidden' | 'busy' | 'context_changed' | 'unavailable' | 'unknown'
  message?: string
}
type Selection = {
  kind: 'application' | 'general'
  projectType: XpertProjectTypeRef
  name: string
  xpertIds?: string[]
  view?: View
}

// Keep the host adapter usable with the pinned ChatKit package until the matching frame ships.
export type ChatProjectRequest = { assistantId: string } & (
  | { action: 'types' }
  | { action: 'preview'; projectType: XpertProjectTypeRef }
  | { action: 'prepareView'; view: View }
  | ({ action: 'create' } & Selection)
  | { action: 'open'; view: View; id: string }
)

type Context = {
  current: () => boolean
  types: () => Promise<XpertProjectTypeCatalog>
  preview: (view?: View) => Promise<Team | Failure>
  create: (input: Selection) => Promise<{ id: string } | Failure>
  open: (view: View, id: string) => Promise<boolean | void>
}

function sameType(a: XpertProjectTypeRef, b: XpertProjectTypeRef) {
  return a.applicationKey === b.applicationKey && a.projectTypeKey === b.projectTypeKey
}

function failure(code: Failure['code']): Failure {
  return { success: false, code }
}

export function createHostProjectHandler(resolve: (assistantId: string, fromView: boolean) => Context) {
  let pending = false
  let preparing = false
  let prepared:
    | {
        context: Context
        view: View
        assistantId: string
        type: XpertProjectTypeRef
        createdId?: string
      }
    | undefined

  return async (request: ChatProjectRequest) => {
    const { assistantId, action } = request
    const view = action === 'create' || action === 'prepareView' || action === 'open' ? request.view : undefined
    if (view && (!view.viewKey || typeof view.viewKey !== 'string')) return failure('forbidden')
    const context = resolve(assistantId, !!view)
    const check = () => {
      if (!context.current()) throw new Error('Project creation context changed')
    }
    check()
    if (action === 'types') {
      const catalog = await context.types()
      check()
      // The public ChatKit label accepts an open locale dictionary rather than fixed interface keys.
      return {
        ...catalog,
        items: catalog.items.map(({ title, applicationTitle, ...item }) => ({
          ...item,
          title: typeof title === 'string' ? title : { ...title },
          applicationTitle: typeof applicationTitle === 'string' ? applicationTitle : { ...applicationTitle }
        }))
      }
    }
    if (action === 'preview' || action === 'prepareView') {
      if (action === 'prepareView') {
        if (!view) return failure('forbidden')
        if (pending || preparing) return failure('busy')
        preparing = true
        prepared = undefined
      }
      try {
        const team = await context.preview(view)
        check()
        if ('code' in team) return team
        if (
          !team.assistants.some((item) => item.id === assistantId) ||
          (action === 'preview' && !sameType(team.projectType, request.projectType))
        )
          throw new Error('Project creation context changed')
        if (action === 'prepareView') prepared = { context, assistantId, view: request.view, type: team.projectType }
        return team
      } finally {
        if (action === 'prepareView') preparing = false
      }
    }
    const session =
      view &&
      prepared?.assistantId === assistantId &&
      prepared.view.viewKey === view.viewKey &&
      prepared.view.projectId === view.projectId &&
      prepared.context.current()
        ? prepared
        : undefined
    if (view && !session) return failure('context_changed')
    if (pending || preparing) return failure('busy')
    if (action === 'open') {
      if (!session?.createdId || session.createdId !== request.id) return failure('forbidden')
      pending = true
      try {
        const opened = await session.context.open(session.view, session.createdId)
        return { opened: opened !== false }
      } finally {
        pending = false
      }
    }
    if (action !== 'create') return failure('forbidden')
    const { kind, projectType, xpertIds } = request
    const name = request.name.trim()
    if (
      !name ||
      !projectType.applicationKey ||
      !projectType.projectTypeKey ||
      (kind !== 'application' && kind !== 'general') ||
      (kind === 'application' ? !Array.isArray(xpertIds) || !xpertIds.includes(assistantId) : xpertIds !== undefined) ||
      (session && (session.createdId || kind !== 'application' || !sameType(session.type, projectType)))
    )
      throw new Error('Invalid project creation request')
    pending = true
    try {
      const project = await context.create({ name, projectType, kind, xpertIds, view })
      check()
      if ('code' in project) return project
      if (session) session.createdId = project.id
      return { id: project.id }
    } catch (error) {
      // A lost response or conflict must not lead to another write from the same form.
      if (
        error &&
        typeof error === 'object' &&
        'status' in error &&
        typeof error.status === 'number' &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 409
      )
        return failure(error.status === 403 ? 'forbidden' : 'unavailable')
      if (session) prepared = undefined
      return failure('unknown')
    } finally {
      pending = false
    }
  }
}
