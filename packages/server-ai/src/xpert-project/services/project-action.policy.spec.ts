import { ForbiddenException } from '@nestjs/common'
import { configuration, files, timeline } from '../views/project-views'
import {
    canProjectAction,
    isProjectMemberRole,
    fileOperations,
    projectHostAccess,
    visitorReadActions,
    taskOperations,
    type ProjectAction,
    type ProjectSubject
} from './project-action.policy'
import { toProjectViewAccess } from './project-view-access'

const reads: ProjectAction[] = [
    'task.read',
    'file.read',
    'file.download',
    'conversation.read',
    'project.configuration.read'
]
const writes: ProjectAction[] = [
    'task.update',
    'pipeline.execute',
    'file.upload',
    'file.update',
    'file.delete',
    'project.configuration.update'
]
const actions = [...reads, ...writes]
const allowed = (subject: ProjectSubject | null) => actions.filter((action) => canProjectAction(subject, action))

describe('project action policy', () => {
    it.each(['owner', 'manager', 'editor', 'member'] as const)('projects current %s capabilities', (role) => {
        expect(isProjectMemberRole(role)).toBe(true)
        expect(allowed({ role, archived: false })).toEqual(role === 'member' ? reads : actions)
        expect(allowed({ role, archived: true })).toEqual(reads)
        for (const archived of [true, false]) {
            const access = toProjectViewAccess(role, archived ? 'archived' : 'active')
            for (const operations of [taskOperations, fileOperations]) {
                for (const [key, action] of operations) {
                    const level = projectHostAccess(operations, key)
                    expect(canProjectAction({ role, archived }, action)).toBe(
                        level === 'read' ? access.canRead : access.canEdit
                    )
                }
            }
        }
    })
    it.each(['visitor', 'assistant', 'unknown', ''])('rejects %s as project membership evidence', (role) => {
        expect(isProjectMemberRole(role)).toBe(false)
    })
    it('preserves scoped file operation denials without requiring an action for timeline data', () => {
        expect(visitorReadActions(files.viewKey, { 'file.read': true })).toEqual(['list', 'read'])
        expect(visitorReadActions(files.viewKey, {})).toEqual([])
        expect(allowed({ role: 'visitor', viewKey: timeline.viewKey })).toEqual(['task.read'])
    })

    it('does not expose runtime command authority as interactive edit rights', () => {
        expect(allowed({ role: 'assistant', archived: false })).toEqual(reads)
        const command = { role: 'assistant', archived: false, command: 'task.update' } as const
        expect(allowed(command)).toEqual([...reads, 'task.update'])
        expect(allowed({ ...command, archived: true })).toEqual(reads)
        expect(() => toProjectViewAccess('assistant', 'active')).toThrow(ForbiddenException)
    })
    it('separates project history from individual View reads and denies configuration actions', () => {
        expect(allowed({ role: 'visitor' })).toEqual(['conversation.read'])
        expect(allowed({ role: 'visitor', viewKey: configuration.viewKey })).toEqual(['project.configuration.read'])
        expect(visitorReadActions(configuration.viewKey)).toEqual([])
        expect(allowed({ role: 'visitor', viewKey: timeline.viewKey })).toEqual(['task.read'])
        expect(allowed({ role: 'visitor', viewKey: files.viewKey })).toEqual(['file.read', 'file.download'])
        expect(visitorReadActions(timeline.viewKey)).toEqual([
            'pipeline-list',
            'pipeline-graph',
            'pipeline-rounds',
            'pipeline-analytics'
        ])
        expect(visitorReadActions(files.viewKey)).toEqual(['list', 'read', 'download'])
    })
    it('denies missing identity, unsupported Views and unmapped operations', () => {
        expect(allowed(null)).toEqual([])
        expect(allowed({ role: 'visitor', viewKey: 'other' })).toEqual([])
        expect(visitorReadActions('other')).toEqual([])
        expect(taskOperations.has('toString')).toBe(false)
        // @ts-expect-error Unknown operations are also rejected at runtime.
        expect(canProjectAction({ role: 'owner', archived: false }, 'project.unknown')).toBe(false)
    })
})
