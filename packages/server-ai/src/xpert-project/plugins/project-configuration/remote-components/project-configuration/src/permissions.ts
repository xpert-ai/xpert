import type { ProjectConfigurationOverview } from '@xpert-ai/contracts'

export function configurationPermissions(
    overview: Pick<ProjectConfigurationOverview, 'canEdit' | 'canManage' | 'isOwner'> | null,
    summaryOnly: boolean
) {
    const edit = !summaryOnly && overview?.canEdit === true
    const manage = edit && overview?.canManage === true
    const grants = {
        'project.configuration.update': edit,
        'project.configuration.manage': manage,
        'project.ownership.transfer': manage && overview?.isOwner === true,
        'project.delete': manage && overview?.isOwner === true
    }
    return {
        can(action: keyof typeof grants) {
            return Object.prototype.hasOwnProperty.call(grants, action) && grants[action] === true
        }
    }
}
