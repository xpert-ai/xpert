/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { ExecutionIndicators } from '../execution-indicators'
import { pipelineExecutions } from './executions'
import { texts } from '../i18n'
import { request } from '../bridge'
import type { Attempt } from '../model'
jest.mock('../bridge', () => ({ canOpenExecution: () => true, request: jest.fn() }))
beforeEach(() => {
    jest.mocked(request).mockReset()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})
jest.mock('../../../../../shared/coding-tools/coding-tool-icon', () => ({ CodingToolIcon: () => null }))
jest.mock('@xpert-ai/shadcn-ui', () => {
    const React = jest.requireActual<typeof import('react')>('react')
    const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children)
    return {
        Popover: box,
        PopoverContent: box,
        PopoverTrigger: box,
        Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => React.createElement('button', props),
        Tooltip: box,
        TooltipContent: box,
        TooltipTrigger: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => React.createElement('button', props),
        cn: (...items: string[]) => items.filter(Boolean).join(' ')
    }
})

it('separates successful Assistant and failed CLI retries and opens the selected delegated attempt', async () => {
    const send = jest.mocked(request)
    send.mockClear()
    send.mockImplementation(async (method) =>
        method === 'executeAction'
            ? {
                  success: true,
                  data: {
                      target: 'workbench.view',
                      viewKey: 'platform.coding-execution__execution',
                      selectionId: 'invocation-2',
                      projectId: 'project'
                  }
              }
            : { success: true }
    )
    const parent: Attempt = {
        id: 'parent',
        taskId: 'task',
        attempt: 1,
        status: 'succeeded',
        runtimeProvider: 'xpert-task',
        agentExecutionId: 'native',
        delegations: [1, 2, 3, 4].map((number) => ({
            id: `child-${number}`,
            taskId: 'coding-task',
            taskTitle: 'Implement health check',
            attempt: number,
            status: 'failed',
            invocationStatus: 'failed',
            invocationId: `invocation-${number}`,
            runtimeProvider: number === 4 ? 'claude-computer' : 'codex-computer',
            runtimeToolId: number === 4 ? 'claude' : 'codex',
            error: `network-${number}`
        }))
    }
    const container = document.createElement('div'),
        root = createRoot(container),
        onError = jest.fn()
    document.body.append(container)
    try {
        await act(async () =>
            root.render(
                React.createElement(ExecutionIndicators, {
                    title: 'Development',
                    attempts: [parent],
                    locale: 'zh-Hans',
                    t: texts('zh-Hans'),
                    onError
                })
            )
        )
        expect(container.textContent).toContain(texts('zh-Hans').assistantLabel)
        expect(container.querySelectorAll('[data-delegated-execution]')).toHaveLength(4)
        expect(container.querySelector('button span')!.className).toContain('bg-[var(--success)]')
        expect(container.querySelector('[data-delegated-execution="child-2"]')!.textContent).toContain('network-2')
        await act(async () =>
            container.querySelector<HTMLButtonElement>('[data-delegated-execution="child-2"] button')!.click()
        )
        expect(send).toHaveBeenNthCalledWith(1, 'executeAction', {
            actionKey: 'execution-target',
            input: { taskExecutionId: 'child-2', destination: 'execution' }
        })
        expect(send).toHaveBeenNthCalledWith(
            2,
            'invokeClientCommand',
            expect.objectContaining({
                payload: expect.objectContaining({
                    viewKey: 'platform.coding-execution__execution',
                    selectionId: 'invocation-2'
                })
            })
        )
        expect(onError).not.toHaveBeenCalled()
    } finally {
        await act(async () => root.unmount())
        container.remove()
    }
})
it('opens the precise visible attempt after lane deduplication and after switching rounds', async () => {
    const send = jest.mocked(request)
    send.mockImplementation(async (method, args) =>
        method === 'executeAction'
            ? {
                  success: true,
                  data: {
                      target: 'assistant.execution',
                      projectId: 'project',
                      conversationId: 'conversation',
                      threadId: 'thread',
                      executionId: args.input.taskExecutionId === 'current' ? 'native-current' : 'native-old'
                  }
              }
            : { success: true }
    )
    const attempts: Attempt[] = [
        { id: 'old', taskId: 'task', attempt: 1, status: 'succeeded', agentExecutionId: 'native-old' },
        {
            id: 'current',
            taskId: 'task',
            attempt: 2,
            status: 'failed',
            runtimeStatus: 'success',
            outputSummary: 'rejected',
            agentExecutionId: 'native-current'
        },
        { id: 'alias', taskId: 'other-task', attempt: 3, status: 'succeeded', agentExecutionId: 'native-current' }
    ]
    const current = [
        { taskIds: ['task'], executionIds: ['current'] },
        { taskIds: ['other-task'], executionIds: ['alias'] }
    ]
    const graph = { nodes: current, tasks: { executions: attempts } }
    const container = document.createElement('div'),
        root = createRoot(container),
        onError = jest.fn()
    document.body.append(container)
    const render = async (nodes: typeof current) =>
        act(async () =>
            root.render(
                React.createElement(ExecutionIndicators, {
                    title: 'Lane',
                    attempts: pipelineExecutions(graph, nodes),
                    locale: 'zh-Hans',
                    t: texts('zh-Hans'),
                    onError
                })
            )
        )
    try {
        await render(current)
        expect(container.querySelectorAll('button')).toHaveLength(1)
        expect(container.querySelector('button span')!.className).toContain('bg-[var(--success)]')
        expect(container.querySelector('button')!.getAttribute('aria-label')).toContain('未通过验收')
        await act(async () => container.querySelector('button')!.click())
        expect(send).toHaveBeenNthCalledWith(1, 'executeAction', {
            actionKey: 'execution-target',
            input: { taskExecutionId: 'current', destination: 'execution' }
        })
        expect(send).toHaveBeenNthCalledWith(
            2,
            'invokeClientCommand',
            expect.objectContaining({ payload: expect.objectContaining({ executionId: 'native-current' }) })
        )
        await render([{ taskIds: ['task'], executionIds: ['old'] }])
        await act(async () => container.querySelector('button')!.click())
        expect(send).toHaveBeenNthCalledWith(3, 'executeAction', {
            actionKey: 'execution-target',
            input: { taskExecutionId: 'old', destination: 'execution' }
        })
        expect(send).toHaveBeenNthCalledWith(
            4,
            'invokeClientCommand',
            expect.objectContaining({ payload: expect.objectContaining({ executionId: 'native-old' }) })
        )
        expect(onError).not.toHaveBeenCalled()
    } finally {
        await act(async () => root.unmount())
        container.remove()
    }
})

it('groups lane history by task and keeps unavailable executions readable without navigating', async () => {
    const attempts: Attempt[] = [
        { id: 'a', taskId: 'plan', attempt: 1, status: 'failed', error: 'Connection lost' },
        { id: 'b', taskId: 'plan', attempt: 2, status: 'succeeded', agentExecutionId: 'b' },
        { id: 'c', taskId: 'build', attempt: 1, status: 'succeeded', agentExecutionId: 'c' }
    ]
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
        await act(async () =>
            root.render(
                React.createElement(ExecutionIndicators, {
                    title: 'Delivery',
                    variant: 'lane',
                    taskTitles: new Map([
                        ['plan', 'Planning'],
                        ['build', 'Build']
                    ]),
                    attempts,
                    locale: 'en',
                    t: texts('en'),
                    onError: jest.fn()
                })
            )
        )
        expect(container.querySelector('button')!.textContent).toBe('3 runs')
        expect(container.querySelector('h3')!.textContent).toBe('Execution history · 3')
        const groups = Array.from(container.querySelectorAll('section'))
        expect(groups.map((group) => group.querySelector('h4')!.textContent).sort()).toEqual(['Build', 'Planning'])
        const plan = groups.find((group) => group.querySelector('h4')!.textContent === 'Planning')!
        const entries = plan.querySelectorAll('button')
        expect(entries[0].textContent).toContain('Attempt 2')
        expect(entries[1].textContent).toContain('Connection lost')
        expect(entries[1].getAttribute('aria-disabled')).toBe('true')
        await act(async () => entries[1].click())
        expect(request).not.toHaveBeenCalled()
    } finally {
        await act(async () => root.unmount())
    }
})
