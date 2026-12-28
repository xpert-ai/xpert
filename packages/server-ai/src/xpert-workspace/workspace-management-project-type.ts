import type { XpertProjectTypeRef } from '@xpert-ai/contracts'

/** Stable platform identity for the Project that bridges a Workspace to management Views. */
export const WORKSPACE_MANAGEMENT_PROJECT_TYPE: XpertProjectTypeRef = {
    applicationKey: 'platform',
    projectTypeKey: 'workspace-management'
}

export const WORKSPACE_MANAGEMENT_PROJECT_TYPE_SNAPSHOT = {
    applicationTitle: { en_US: 'Platform', zh_Hans: '平台' },
    title: { en_US: 'Workspace management', zh_Hans: '工作区管理' },
    binding: { kind: 'project' as const }
}

export function isWorkspaceManagementProjectType(ref?: XpertProjectTypeRef | null) {
    return (
        ref?.applicationKey === WORKSPACE_MANAGEMENT_PROJECT_TYPE.applicationKey &&
        ref?.projectTypeKey === WORKSPACE_MANAGEMENT_PROJECT_TYPE.projectTypeKey
    )
}
