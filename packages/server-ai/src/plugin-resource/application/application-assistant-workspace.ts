import type { IPluginApplicationInstallation } from '@xpert-ai/contracts'

/** Explicitly associated standalone Assistants retain their original authoring workspace. */
export function applicationAssistantWorkspace(
    installation: Pick<IPluginApplicationInstallation, 'resourceRefs' | 'workspaceId'>,
    id: string
) {
    const reference = Object.entries(installation.resourceRefs ?? {}).find(
        ([key, value]) => key.startsWith('role:') && value === id
    )
    return (reference && installation.resourceRefs[`workspace:${reference[0]}`]) || installation.workspaceId
}
