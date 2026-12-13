import type { ProjectConfigurationAction, TXpertProjectAccessRole } from '@xpert-ai/contracts'
import type { ProjectHumanAccess } from '@xpert-ai/plugin-sdk'
import { configuration, files, timeline } from '../views/project-views'

// Check membership or the current project's visibility before applying these domain rules.
export const projectOverviewAction = 'project.overview.read' as const

const rules = {
    'task.read': { level: 'read', sharedView: timeline.viewKey },
    'task.update': { level: 'edit' },
    'pipeline.execute': { level: 'edit' },
    'file.read': { level: 'read', sharedView: files.viewKey },
    'file.download': { level: 'read', sharedView: files.viewKey },
    'file.upload': { level: 'edit' },
    'file.update': { level: 'edit' },
    'file.delete': { level: 'edit' },
    'conversation.read': { level: 'read', sharedProject: true },
    'project.configuration.read': { level: 'read', sharedView: configuration.viewKey },
    'project.configuration.update': { level: 'edit' }
} as const

export type ProjectAction = keyof typeof rules
export type ProjectSubject =
    | Pick<ProjectHumanAccess, 'role' | 'archived'>
    | { role: 'visitor'; viewKey?: string; readActions?: readonly string[] }

// The View read grant is the complete authority for scoped subjects. File operations also require an action grant.
export function scopedViewSubject({ viewKey, readActions }: { viewKey: string; readActions: readonly string[] }) {
    return {
        role: 'visitor' as const,
        viewKey,
        ...(viewKey === files.viewKey && { readActions }),
        archived: false,
        canManage: false
    }
}

export function isProjectAction(action: string): action is ProjectAction {
    return Object.prototype.hasOwnProperty.call(rules, action)
}

export function canReadSharedProjectView(slot: string, viewKey: string): boolean {
    const view = projectViewActions.find((view) => view.slot === slot && view.viewKey === viewKey)
    return !!view && canProjectAction({ role: 'visitor', viewKey }, view.read)
}

export function isProjectEditor(role: string) {
    return role === 'owner' || role === 'manager' || role === 'editor'
}

export function isProjectMemberRole(role: string): role is TXpertProjectAccessRole {
    return role === 'member' || isProjectEditor(role)
}

export function canProjectAction(subject: ProjectSubject | null | undefined, action: ProjectAction): boolean {
    if (!subject || !isProjectAction(action)) return false
    const rule = rules[action]
    if (subject.role === 'visitor') {
        if ('sharedProject' in rule) return !subject.viewKey && !subject.readActions
        if (rule.level !== 'read' || !('sharedView' in rule) || rule.sharedView !== subject.viewKey) return false
        const operations = projectViewActions.find((view) => view.viewKey === subject.viewKey)?.operations
        return !subject.readActions || subject.readActions.some((key) => operations?.get(key) === action)
    }
    // Assistant runtime authority is checked separately. Never expose its command privileges to a UI.
    if (subject.role !== 'assistant' && !isProjectMemberRole(subject.role)) return false
    if (rule.level === 'read') return true
    return subject.archived === false && isProjectEditor(subject.role)
}

// Only explicitly mapped queries may be exposed to a scoped project View.
// Other View operations retain their own resource/management checks and remain private.
export const taskOperations: ReadonlyMap<string, ProjectAction> = new Map<string, ProjectAction>([
    ['pipeline-list', 'task.read'],
    ['pipeline-graph', 'task.read'],
    ['pipeline-rounds', 'task.read'],
    ['pipeline-analytics', 'task.read'],
    ['change', 'task.update'],
    ['decide-task', 'task.update'],
    ['decide-task-reference', 'task.update'],
    ['cancel-attempt', 'task.update'],
    ['request-check', 'task.update'],
    ['pipeline-decision', 'pipeline.execute'],
    ['pipeline-next-round', 'pipeline.execute'],
    ['pipeline-cancel', 'pipeline.execute'],
    ['pipeline-retry', 'pipeline.execute'],
    ['pipeline-provider-action', 'pipeline.execute']
])
export const fileOperations: ReadonlyMap<string, ProjectAction> = new Map<string, ProjectAction>([
    ['list', 'file.read'],
    ['read', 'file.read'],
    ['download', 'file.download'],
    ['upload', 'file.upload'],
    ['save', 'file.update'],
    ['delete', 'file.delete']
])

export function projectHostAccess(operations: ReadonlyMap<string, ProjectAction>, key: string) {
    const action = operations.get(key)
    return action ? rules[action].level : undefined
}

// The capability still enforces owner, manager, consent and resource checks for each mutation.
// Run-as acceptance and runtime connector choices have their own actor/consent checks.
const configurationWrites = [
    'instructions',
    'skill-upload',
    'type-save',
    'expert-add',
    'expert-remove',
    'member-add',
    'member-role',
    'member-remove',
    'member-owner',
    'member-invite',
    'invitation-revoke',
    'skill-install',
    'skill-toggle',
    'skill-remove',
    'connector-add',
    'connector-remove',
    'connector-connect',
    'connector-cancel',
    'automation-save',
    'automation-pause',
    'automation-resume',
    'automation-delete',
    'automation-propose',
    'delete'
] as const satisfies readonly (ProjectConfigurationAction | 'instructions' | 'skill-upload')[]

export type ConfigurationWrite = (typeof configurationWrites)[number]

export const configurationOperations: ReadonlyMap<string, ProjectAction> = new Map(
    configurationWrites.map((key) => [key, 'project.configuration.update'] as const)
)

export const projectViewActions = [
    { ...timeline, read: 'task.read', operations: taskOperations },
    { ...files, read: 'file.read', operations: fileOperations },
    {
        ...configuration,
        read: 'project.configuration.read',
        operations: configurationOperations
    }
] as const

export const viewActions = Array.from(
    new Set(projectViewActions.flatMap((view) => [view.read, ...view.operations.values()]))
)

export function visitorReadActions(viewKey: string, allowed?: Readonly<Record<string, boolean>>) {
    const operations = projectViewActions.find((view) => view.viewKey === viewKey)?.operations
    if (!operations) return []
    const subject = { role: 'visitor', viewKey } as const
    return Array.from(operations)
        .filter(([, action]) => canProjectAction(subject, action) && (!allowed || allowed[action] === true))
        .map(([key]) => key)
}

export function visitorProjectViews(allowed: Readonly<Record<string, boolean>>) {
    return projectViewActions
        .filter((view) => allowed[view.read] === true && canReadSharedProjectView(view.slot, view.viewKey))
        .map(({ slot, viewKey }) => ({ slot, viewKey, readActions: visitorReadActions(viewKey, allowed) }))
}
