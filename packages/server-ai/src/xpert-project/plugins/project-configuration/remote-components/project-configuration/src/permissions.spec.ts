import { configurationPermissions } from './permissions'

it('restricts incomplete, summary-only and inconsistent configuration grants', () => {
    const owner = { canEdit: true, canManage: true, isOwner: true }
    for (const permissions of [
        configurationPermissions(null, false),
        configurationPermissions(owner, true),
        configurationPermissions({ ...owner, canEdit: false }, false)
    ]) {
        expect(permissions.can('project.configuration.update')).toBe(false)
        expect(permissions.can('project.configuration.manage')).toBe(false)
        expect(permissions.can('project.delete')).toBe(false)
        expect(permissions.can('project.ownership.transfer')).toBe(false)
    }
    const manager = configurationPermissions({ ...owner, isOwner: false }, false)
    expect(manager.can('project.configuration.manage')).toBe(true)
    expect(manager.can('project.delete')).toBe(false)
    expect(configurationPermissions(owner, false).can('project.delete')).toBe(true)
})
