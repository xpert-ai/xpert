import { EVENT_INBOX_FEATURE, WORKSPACE_FILES_FEATURE, type IXpert } from '@xpert-ai/contracts'

export const ACTIVITY_CENTER_FEATURE = 'platform.activity-center'

/** The host supports workspace-backed authoring. This does not grant the viewer edit access. */
export const ASSISTANT_AUTHORING_FEATURE = 'platform.assistant-authoring'

export function agentViewFeatures(assistant: Pick<IXpert, 'active' | 'workspaceId'>, declared: string[]) {
    const features = new Set([...declared, EVENT_INBOX_FEATURE, WORKSPACE_FILES_FEATURE, ACTIVITY_CENTER_FEATURE])
    // A middleware cannot enable authoring on an inactive or unbound Assistant.
    if (assistant.active !== false && assistant.workspaceId?.trim()) features.add(ASSISTANT_AUTHORING_FEATURE)
    else features.delete(ASSISTANT_AUTHORING_FEATURE)
    return [...features]
}
