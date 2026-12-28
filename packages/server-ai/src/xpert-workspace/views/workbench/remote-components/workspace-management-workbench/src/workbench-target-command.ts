import { WORKBENCH_NAVIGATION_OPEN_COMMAND } from '@xpert-ai/contracts'

export function workspaceProjectSwitchRequest(projectId: string) {
    return {
        commandKey: WORKBENCH_NAVIGATION_OPEN_COMMAND,
        payload: { target: 'assistant.project' as const, projectId }
    }
}
