/** @jest-environment jsdom */
import { taskPermissions, pipelinePermissions } from '../permissions'
import { canOpenWorkspace, canOpenExecution, connect, hasClientCommand, hasViewAction, request } from '../bridge'

jest.mock('@xpert-ai/shadcn-ui', () => ({ applyRemoteComponentTheme: jest.fn() }))

it('uses the actions and navigation commands advertised by the current host', () => {
    const disconnect = connect(jest.fn(), jest.fn())
    const init = (manifest: object) =>
        window.dispatchEvent(
            new MessageEvent('message', {
                source: window.parent,
                data: { channel: 'xpertai.remote_component', type: 'init', instanceId: 'example', manifest }
            })
        )
    try {
        const tasks = taskPermissions({ canEditPlan: true })
        const pipeline = pipelinePermissions({ permissions: { canEdit: true, canManage: true } })
        expect(tasks.can('task.update')).toBe(false)
        expect(pipeline.can('pipeline.decide')).toBe(false)
        init({
            actions: [
                { key: 'change' },
                { key: 'pipeline-decision' },
                { key: 'pipeline-catalog' },
                { key: 'pipeline-refresh' },
                { key: 'execution-target' },
                { key: 'workspace-target' }
            ],
            clientCommands: [{ key: 'workbench.navigation.open' }]
        })
        expect(tasks.can('task.update')).toBe(true)
        expect(tasks.can('task.decide')).toBe(false)
        expect(taskPermissions({ canEditPlan: false }).can('task.update')).toBe(false)
        expect(pipeline.can('pipeline.decide')).toBe(true)
        expect(pipelinePermissions({ permissions: { canEdit: false, canManage: false } }).can('pipeline.decide')).toBe(
            false
        )
        expect(hasViewAction('pipeline-catalog')).toBe(true)
        expect(hasViewAction('pipeline-refresh')).toBe(true)
        expect(hasClientCommand('workbench.navigation.open')).toBe(true)
        expect(canOpenExecution()).toBe(true)
        expect(canOpenWorkspace()).toBe(true)
        init({ actions: [{ key: 'pipeline-list' }] })
        expect(tasks.can('task.update')).toBe(false)
        expect(pipeline.can('pipeline.decide')).toBe(false)
        expect(canOpenExecution()).toBe(false)
        expect(canOpenWorkspace()).toBe(false)
        expect(hasViewAction('pipeline-list')).toBe(true)
        expect(hasViewAction('pipeline-catalog')).toBe(false)
        expect(hasViewAction('pipeline-refresh')).toBe(false)
        expect(hasClientCommand('workbench.navigation.open')).toBe(false)
    } finally {
        disconnect()
    }
})

it('stops actions and commands removed from the manifest before posting a request', async () => {
    const disconnect = connect(jest.fn(), jest.fn())
    const send = jest.spyOn(window.parent, 'postMessage')
    try {
        window.dispatchEvent(
            new MessageEvent('message', {
                source: window.parent,
                data: {
                    channel: 'xpertai.remote_component',
                    type: 'init',
                    instanceId: 'example',
                    manifest: { actions: [{ key: 'pipeline-list' }] }
                }
            })
        )
        expect(hasViewAction('pipeline-list')).toBe(true)
        for (const actionKey of ['change', 'pipeline-next-round', 'unknown']) {
            await expect(request('executeAction', { actionKey })).rejects.toThrow('View action unavailable')
        }
        await expect(request('invokeClientCommand', { commandKey: 'workbench.navigation.open' })).rejects.toThrow()
        expect(send).not.toHaveBeenCalled()
    } finally {
        send.mockRestore()
        disconnect()
    }
})

it('preserves the host error code for recovery without copying untrusted error fields', async () => {
    const disconnect = connect(jest.fn(), jest.fn())
    const send = jest.spyOn(window.parent, 'postMessage')
    const envelope = { channel: 'xpertai.remote_component', instanceId: 'example' }
    const deliver = (body: object) =>
        window.dispatchEvent(new MessageEvent('message', { source: window.parent, data: { ...envelope, ...body } }))
    try {
        const actionKey = 'pipeline-operation-action'
        deliver({ type: 'init', manifest: { actions: [{ key: actionKey }] } })
        const result = request('executeAction', { actionKey })
        const posted: unknown = send.mock.calls.at(-1)?.[0]
        if (!posted || typeof posted !== 'object' || !('requestId' in posted)) throw new Error('Request missing')
        deliver({
            type: 'error',
            requestId: posted.requestId,
            message: 'Test conflict',
            code: 'RECOVERY_RESULT_NOT_READY',
            privateData: 'private'
        })
        await expect(result).rejects.toMatchObject({ code: 'RECOVERY_RESULT_NOT_READY' })
        await expect(result).rejects.not.toHaveProperty('privateData')
    } finally {
        send.mockRestore()
        disconnect()
    }
})
