import type { ProjectConfigurationOverview } from '@xpert-ai/contracts'
import { createViewPermissions } from '../../../../../../shared/view-permissions'

export function configurationPermissions(
    overview: Pick<ProjectConfigurationOverview, 'canEdit' | 'canManage' | 'isOwner'> | null,
    summaryOnly: boolean
) {
    const edit = !summaryOnly && overview?.canEdit === true
    const manage = edit && overview?.canManage === true
    return createViewPermissions({
        'project.configuration.update': edit,
        'project.configuration.manage': manage,
        'project.ownership.transfer': manage && overview?.isOwner === true,
        'project.delete': manage && overview?.isOwner === true
    })
}
