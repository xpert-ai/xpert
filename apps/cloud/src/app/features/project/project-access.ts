import { Injectable, inject } from '@angular/core'
import type { TXpertProjectAccessSummary } from '@xpert-ai/contracts'
import { PublicProjectSessionService } from '@cloud/app/@core/services/public-project-session.service'

type ProjectAction =
  | 'task.read'
  | 'file.read'
  | 'project.configuration.read'
  | 'project.list'
  | 'project.content.read'
  | 'conversation.read'
  | 'assistant.use'
  | 'view.interact'
const viewSlots = new Map<ProjectAction, string>([
  ['task.read', 'task.management'],
  ['file.read', 'project.files'],
  ['project.configuration.read', 'project.configuration']
])

const pages = new Map<string, ProjectAction>([
  ['timeline', 'task.read'],
  ['files', 'file.read'],
  ['config', 'project.configuration.read'],
  ['library', 'project.content.read'],
  ['application', 'project.content.read'],
  ['pipelines', 'project.content.read'],
  ['tasks', 'conversation.read']
])

// Route admission precedes the overview. Only a granted View may mount after the project loads.
@Injectable({ providedIn: 'root' })
export class ProjectAccessContext {
  readonly session = inject(PublicProjectSessionService, { optional: true })
  readonly unavailable = () => this.session?.unavailable() ?? false

  canEnter(path: string) {
    const action = pages.get(path)
    return !this.session || path === '' || (!!action && (action === 'conversation.read' || viewSlots.has(action)))
  }

  canOpen(path: string, member?: TXpertProjectAccessSummary | null) {
    const action = pages.get(path)
    return path === '' || (!!action && this.can(action, member))
  }

  can(action: ProjectAction, member?: TXpertProjectAccessSummary | null) {
    if (this.session) {
      if (action === 'conversation.read') return this.session.allowedActions().includes(action)
      const slot = viewSlots.get(action)
      return !!slot && this.session.views().some((view) => view.slot === slot)
    }
    switch (action) {
      case 'assistant.use':
        return member?.capabilities.canUse === true
      case 'project.list':
        return true
      case 'view.interact':
      case 'conversation.read':
      case 'project.content.read':
        return member?.capabilities.canRead === true
      default:
        return viewSlots.has(action) && member?.capabilities.canRead === true
    }
  }
}
