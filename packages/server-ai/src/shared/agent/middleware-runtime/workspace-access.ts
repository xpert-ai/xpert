import {
    WorkspaceAccessRuntimeCapability,
    type WorkspaceAccessApi,
    type RuntimeCapabilityReader,
    type RuntimeCapabilityRegistry,
    type RuntimeIdentityScope
} from '@xpert-ai/plugin-sdk'

/** Never inherit the explicit background API into a bound Agent or View. */
export function bindWorkspaceAccess(
    target: RuntimeCapabilityRegistry,
    source: RuntimeCapabilityReader,
    scope: RuntimeIdentityScope
) {
    const { tenantId, organizationId, userId, workspaceId } = scope
    if (scope.projectId != null || !tenantId || !organizationId || !userId || !workspaceId) return
    const bound = { actor: { tenantId, organizationId, userId }, workspaceId }
    const api = source.get(WorkspaceAccessRuntimeCapability)
    if (api)
        target.register<WorkspaceAccessApi>(WorkspaceAccessRuntimeCapability, {
            current: () => api.current(bound),
            assertEdit: () => api.assertEdit(bound),
            assertManage: () => api.assertManage(bound),
            listMembers: (input) => api.listMembers({ ...bound, page: input?.page, pageSize: input?.pageSize })
        })
}
