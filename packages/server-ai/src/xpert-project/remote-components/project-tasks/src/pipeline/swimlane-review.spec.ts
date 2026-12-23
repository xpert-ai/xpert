/** @jest-environment jsdom */
import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { Swimlane } from './swimlane'
import { pipelineTexts } from './i18n'
import type { PipelineGraph } from './bridge'
import { openTaskExecution } from '../execution-navigation'

jest.mock('../bridge', () => ({
    canOpenExecution: () => true,
    saveTaskViewState: jest.fn(),
    getTaskViewState: () => ({ pipelineScale: 0.75 })
}))
jest.mock('../execution-navigation', () => ({
    ...jest.requireActual('../execution-navigation'),
    openTaskExecution: jest.fn()
}))
jest.mock('../../../../../shared/coding-tools/coding-tool-icon', () => ({ CodingToolIcon: () => null }))
jest.mock('@xpert-ai/shadcn-ui', () => {
    const React = jest.requireActual<typeof import('react')>('react')
    const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children)
    return {
        Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => React.createElement('button', props),
        Separator: box,
        Popover: box,
        PopoverTrigger: box,
        PopoverContent: () => null,
        Tooltip: box,
        TooltipContent: box,
        TooltipTrigger: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => React.createElement('button', props),
        cn: (...items: string[]) => items.filter(Boolean).join(' ')
    }
})
it('renders configured labels/icons and inline controls while keeping node and lane execution clicks exact', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const state = {
        lifecycle: 'active',
        readiness: 'ready',
        applicability: 'selected',
        freshness: 'current',
        runtime: 'succeeded'
    }
    const graph = {
        roundId: 'round-at-click',
        instance: { id: 'instance-at-click', title: 'Neutral flow' },
        round: { sequence: 3 },
        definition: {
            lanes: [{ key: 'role', label: 'Review role', roleKey: 'reviewer', order: 0 }],
            stages: [
                { key: 'check', label: 'Configured check', icon: 'code', order: 0 },
                { key: 'finish', label: 'Configured finish', icon: 'shield-check', order: 2 }
            ]
        },
        nodes: [
            {
                id: 'node',
                taskIds: ['task'],
                executionIds: ['current', 'alias'],
                projection: { key: 'check', kind: 'work', title: 'Check', laneKey: 'role', stageKey: 'check', state }
            },
            {
                id: 'control',
                taskIds: [],
                executionIds: [],
                projection: { key: 'route', kind: 'router', title: 'Route', laneKey: null, stageKey: 'check', state }
            },
            {
                id: 'human',
                taskIds: [],
                executionIds: [],
                projection: {
                    key: 'human',
                    kind: 'human_gate',
                    title: 'Approve',
                    laneKey: 'role',
                    stageKey: 'check',
                    state
                }
            },
            {
                id: 'finish',
                taskIds: ['task'],
                executionIds: [],
                projection: { key: 'finish', kind: 'work', title: 'Finish', laneKey: 'role', stageKey: 'finish', state }
            }
        ],
        edges: [
            { key: 'check-route', from: 'check', to: 'route', selection: 'selected' },
            { key: 'edge', from: 'route', to: 'human', label: '满足配置中的审核条件后继续', selection: 'selected' },
            { key: 'human-finish', from: 'human', to: 'finish', selection: 'selected' }
        ],
        tasks: {
            tasks: [{ id: 'task', title: 'Review item' }],
            executions: [
                { id: 'old', taskId: 'task', attempt: 1, status: 'succeeded', agentExecutionId: 'old-native' },
                { id: 'current', taskId: 'task', attempt: 2, status: 'succeeded', agentExecutionId: 'current-native' },
                { id: 'alias', taskId: 'task', attempt: 3, status: 'succeeded', agentExecutionId: 'current-native' }
            ]
        }
    } as PipelineGraph
    const container = document.createElement('div'),
        root = createRoot(container)
    const select = jest.fn(),
        onLaneSelect = jest.fn()
    const render = async (locale = 'zh-Hans') =>
        await act(async () =>
            root.render(
                React.createElement(Swimlane, {
                    graph,
                    locale,
                    t: pipelineTexts(locale),
                    lane: '',
                    selected: null,
                    select,
                    onError: jest.fn(),
                    onLane: jest.fn(),
                    selectedLane: '',
                    onLaneSelect
                })
            )
        )
    try {
        await render()
        expect(container.querySelectorAll('svg[data-icon-name="Code"]')).toHaveLength(2)
        expect(container.querySelectorAll('svg[data-icon-name="ShieldCheck"]')).toHaveLength(2)
        expect(container.querySelectorAll('[role="group"][aria-label="Configured check"]')).toHaveLength(1)
        expect(container.querySelectorAll('[role="group"][aria-label="人工确认 / 批准"]')).toHaveLength(1)
        expect(container.querySelector('[role="group"][aria-label="Route"]')?.textContent).toBe('Route')
        const condition = container.querySelector('svg text')!
        expect([...condition.querySelectorAll('tspan')].map((line) => line.textContent).join('')).toBe(
            graph.edges[1].label
        )
        const buttons = [...container.querySelectorAll<HTMLButtonElement>('button')]
        const check = buttons.find(
            (button) => button.textContent?.includes('Neutral flow') && button.textContent?.includes('Check')
        )!
        const control = buttons.find((button) => button.textContent?.includes('Route'))!
        expect(check.parentElement!.style.top).toBe(control.style.top)
        expect(check.parentElement!.textContent).not.toContain('Assistant')
        const dots = buttons.filter((button) => button.getAttribute('aria-label')?.includes('第 2 次执行'))
        expect(dots).toHaveLength(1)
        const lane = container.querySelector('[data-pipeline-executions="lane"]')!
        expect(lane.querySelectorAll('button')).toHaveLength(1)
        expect(lane.textContent).toBe('1 次')
        await act(async () => dots[0].click())
        expect(openTaskExecution).toHaveBeenCalledWith(
            'current',
            expect.any(String),
            'execution',
            expect.objectContaining({
                pipelineReturn: 'canvas',
                pipelineRoundId: 'round-at-click',
                pipelineInstanceId: 'instance-at-click',
                pipelineScale: 0.75,
                pipelineNodeId: expect.any(String)
            })
        )
        expect(select).not.toHaveBeenCalled()
        await act(async () => check.click())
        expect(select).toHaveBeenCalledWith(graph.nodes[0])
        await act(async () => buttons.find((button) => button.textContent === 'Review role')!.click())
        expect(onLaneSelect).toHaveBeenCalledWith('role')
        graph.nodes[0].projection.state.runtime = 'running'
        for (const locale of ['zh-Hans', 'en-US']) {
            await render(locale)
            const labels = pipelineTexts(locale)
            // The prominent badge must agree with the runtime subtitle, not show business readiness.
            expect(check.querySelector(`[title="${labels.running}"]`)?.textContent).toBe(labels.running)
            expect(check.querySelector(`[title="${labels.ready}"]`)).toBeNull()
            expect(check.textContent).toContain(`${labels.work} · ${labels.running}`)
        }
    } finally {
        await act(async () => root.unmount())
        errors.mockRestore()
    }
})
