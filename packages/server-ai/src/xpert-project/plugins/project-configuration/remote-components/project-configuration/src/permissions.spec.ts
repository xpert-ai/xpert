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
})

it.each([
    { canManage: false, isOwner: false, ownerActions: false },
    { canManage: false, isOwner: true, ownerActions: false },
    { canManage: true, isOwner: false, ownerActions: false },
    { canManage: true, isOwner: true, ownerActions: true }
])(
    'honors separate edit, management and owner grants (manage=$canManage, owner=$isOwner)',
    ({ canManage, isOwner, ownerActions }) => {
        const permissions = configurationPermissions({ canEdit: true, canManage, isOwner }, false)
        expect(permissions.can('project.configuration.update')).toBe(true)
        expect(permissions.can('project.configuration.manage')).toBe(canManage)
        expect(permissions.can('project.ownership.transfer')).toBe(ownerActions)
        expect(permissions.can('project.delete')).toBe(ownerActions)
    }
)
