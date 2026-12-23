// Import the volume module directly so the workspace does not load the entire shared barrel.
import { resolveRuntimeVolume } from '../shared/volume'

export function getWorkspaceRoot(tenantId: string, workspaceId: string): string {
    return resolveRuntimeVolume({
        tenantId,
        catalog: 'workspaces',
        workspaceId
    }).serverRoot
}
