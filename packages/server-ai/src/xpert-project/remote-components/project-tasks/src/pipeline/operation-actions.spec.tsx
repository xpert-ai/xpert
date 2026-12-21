/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { OperationActions } from './operation-actions'
import { readOperationActions, submitOperationAction } from './bridge'
import { approvalGraphFixture } from './__fixtures__/approval-graph'
import { pipelineTexts } from './i18n'
jest.mock('../bridge', () => ({ hasViewAction: (key: string) => key === 'pipeline-operation-action' }))
jest.mock('./bridge', () => ({ readOperationActions: jest.fn(), submitOperationAction: jest.fn() }))
jest.mock('../view-visibility', () => ({ useViewVisible: () => true }))
jest.mock('@xpert-ai/shadcn-ui', () => ({
    ...jest.requireActual('@/components/ui/checkbox'),
    Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />
}))

function operationGraph() {
    return {
        ...approvalGraphFixture(),
        permissions: { canEdit: true, canManage: true },
        instance: {
            id: 'pipeline',
            title: 'Pipeline',
            authority: 'platform' as const,
            ownerRef: 'platform',
            sourceKey: 'test',
            revision: 1,
            updatedAt: new Date().toISOString()
        }
    }
}

it('requires confirmation of the displayed version, submits once and removes the handled action', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    const graph = operationGraph()
    const operationId = '11111111-1111-4111-8111-111111111111'
    const read = jest.mocked(readOperationActions),
        submit = jest.mocked(submitOperationAction)
    read.mockResolvedValue({
        operationId,
        messages: [{ en_US: 'Exact archive approval' }],
        items: [
            {
                key: 'authorize',
                version: 'digest',
                title: { en_US: 'Authorize installation' },
                confirmation: { en_US: 'Install this exact archive; allow restart' }
            }
        ]
    })
    let finishSubmit: () => void = () => {
        throw new Error('No submission in progress')
    }
    submit.mockImplementation(async () => {
        await new Promise<void>((resolve) => {
            finishSubmit = resolve
        })
        read.mockResolvedValue({ operationId, messages: [{ en_US: 'Authorized' }], items: [] })
        return { accepted: true }
    })
    const container = document.createElement('div'),
        root = createRoot(container),
        reload = jest.fn()
    document.body.appendChild(container)
    try {
        const show = (canManage: boolean) =>
            act(async () =>
                root.render(
                    <OperationActions
                        graph={{ ...graph, permissions: { canEdit: true, canManage } }}
                        node={graph.nodes[0]}
                        locale="en"
                        t={pipelineTexts('en')}
                        reload={reload}
                    />
                )
            )
        await show(false)
        expect(container.querySelector<HTMLButtonElement>('[role="checkbox"]')!.disabled).toBe(true)
        expect(container.querySelector<HTMLButtonElement>('button:not([role="checkbox"])')!.disabled).toBe(true)
        expect(submit).not.toHaveBeenCalled()
        await show(true)
        const checkbox = container.querySelector<HTMLButtonElement>('[role="checkbox"]')!
        const action = container.querySelector<HTMLButtonElement>('button:not([role="checkbox"])')!
        expect(action.disabled).toBe(true)
        await act(async () => container.querySelector('label')!.click())
        expect(checkbox.getAttribute('aria-checked')).toBe('true')
        expect(action.disabled).toBe(false)
        await act(async () => checkbox.click())
        expect(checkbox.getAttribute('aria-checked')).toBe('false')
        expect(action.disabled).toBe(true)
        await act(async () => checkbox.click())
        await act(async () => action.click())
        expect(checkbox.disabled).toBe(true)
        expect(action.disabled).toBe(true)
        await act(async () => action.click())
        expect(submit).toHaveBeenCalledTimes(1)
        expect(submit).toHaveBeenCalledWith({ operationId, key: 'authorize', version: 'digest' })
        await act(async () => finishSubmit())
        expect(container.querySelector('button')).toBeNull()
        expect(container.textContent).toContain('Authorized')
        expect(reload).toHaveBeenCalledTimes(1)
    } finally {
        await act(async () => root.unmount())
        container.remove()
    }
})

it.each([
    ['RECOVERY_RESULT_NOT_READY', 'recoveryNoResult'],
    ['RECOVERY_EXECUTION_NOT_SETTLED', 'recoveryWaiting'],
    ['EXECUTOR_VERSION_CHANGED', 'recoveryChanged'],
    ['RECOVERY_IN_PROGRESS', 'recoveryChecking'],
    ['UNRECOGNIZED_ERROR', 'recoveryUnknown']
] as const)('keeps the %s recovery explanation after polling, with no replay', async (code, expected) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    jest.useFakeTimers()
    const graph = operationGraph()
    const t = pipelineTexts('zh-Hans')
    const submit = jest.mocked(submitOperationAction).mockReset()
    submit.mockRejectedValue(Object.assign(new Error('private details'), { code }))
    const read = jest.mocked(readOperationActions).mockReset()
    read.mockResolvedValue({
        operationId: '11111111-1111-4111-8111-111111111111',
        messages: [{ en_US: 'Cannot replay' }],
        items: [
            {
                key: 'reconcile-result',
                version: 'digest',
                title: { en_US: 'Check result' },
                confirmation: { en_US: 'Check existing evidence only' }
            }
        ]
    })
    const container = document.createElement('div')
    const root = createRoot(container)
    const reload = jest.fn()
    document.body.appendChild(container)
    try {
        await act(async () =>
            root.render(<OperationActions graph={graph} node={graph.nodes[0]} locale="zh-Hans" t={t} reload={reload} />)
        )
        await act(async () => container.querySelector('label')!.click())
        const button = container.querySelector<HTMLButtonElement>('button:not([role="checkbox"])')!
        await act(async () => button.click())
        await act(async () => {
            jest.advanceTimersByTime(5000)
        })
        expect(read.mock.calls.length).toBeGreaterThan(1)
        expect(container.querySelector('[role="alert"]')?.textContent).toEqual(t[expected])
        expect(container.textContent).not.toContain('private details')
        expect(button.disabled).toBe(true)
        expect(submit).toHaveBeenCalledTimes(1)
        expect(reload).not.toHaveBeenCalled()
    } finally {
        await act(async () => root.unmount())
        container.remove()
        jest.useRealTimers()
    }
})
