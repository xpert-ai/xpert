import { WORKBENCH_NAVIGATION_OPEN_COMMAND } from '@xpert-ai/contracts'
import { workspaceProjectSwitchRequest } from './workbench-target-command'

describe('workspaceProjectSwitchRequest', () => {
    it('sends the selected Project ID through the ChatKit client command', () => {
        expect(workspaceProjectSwitchRequest('project-1')).toEqual({
            commandKey: WORKBENCH_NAVIGATION_OPEN_COMMAND,
            payload: { target: 'assistant.project', projectId: 'project-1' }
        })
    })
})
