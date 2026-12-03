/** @jest-environment jsdom */
import React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { renderToStaticMarkup } from 'react-dom/server'
import { serialize, deserialize } from 'node:v8'
import { projectPipelineParticipantSchema } from '@xpert-ai/contracts'
import {
    ParticipantConfiguration,
    ParticipantSummary,
    BusinessResult,
    participantBlocked,
    participantNeedsAttention,
    compactLaneParticipants
} from './participants'
import { pipelineGraphSchema } from './bridge'
import { pipelineLayout, readablePipelineLayout, fitReadablePipeline } from './layout'
import { request } from '../bridge'
jest.mock('../bridge', () => ({ request: jest.fn(), graphSchema: jest.requireActual('../bridge').graphSchema }))
jest.mock('../assignee', () => ({ avatarEmoji: () => null }))
jest.mock('@xpert-ai/shadcn-ui', () => {
    const React = jest.requireActual<typeof import('react')>('react')
    return {
        cn: (...values: string[]) => values.filter(Boolean).join(' '),
        Button: ({
            children,
            variant,
            size,
            ...props
        }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) =>
            React.createElement('button', props, children),
        Label: (props: React.LabelHTMLAttributes<HTMLLabelElement>) => React.createElement('label', props),
        Textarea: (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => React.createElement('textarea', props),
        Checkbox: ({
            checked,
            disabled,
            onCheckedChange
        }: {
            checked: boolean
            disabled?: boolean
            onCheckedChange: (value: boolean) => void
        }) =>
            React.createElement('input', {
                type: 'checkbox',
                checked,
                disabled,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => onCheckedChange(e.target.checked)
            }),
        Select: ({
            value,
            onValueChange,
            disabled,
            children
        }: {
            value: string
            disabled?: boolean
            onValueChange: (value: string) => void
            children: React.ReactNode
        }) =>
            React.createElement(
                'select',
                {
                    value,
                    disabled,
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onValueChange(e.target.value)
                },
                React.createElement('option', { value: '' }),
                children
            ),
        SelectTrigger: () => null,
        SelectValue: () => null,
        SelectContent: ({ children }: { children: React.ReactNode }) =>
            React.createElement(React.Fragment, null, children),
        SelectItem: ({ value, children, disabled }: { value: string; children: React.ReactNode; disabled?: boolean }) =>
            React.createElement('option', { value, disabled }, children)
    }
})
const { createPipelinePreview } = require('../../pipeline.preview.mjs')
Object.defineProperty(window, 'structuredClone', {
    configurable: true,
    value: (value: unknown) => deserialize(serialize(value))
})
const reviewer = '11111111-1111-4111-8111-111111111111'
const item = () =>
    projectPipelineParticipantSchema.parse({
        key: 'review',
        roleKey: 'reviewer',
        label: '审核负责人',
        nodeKeys: ['analysis'],
        kind: 'human',
        source: 'domain',
        state: 'ready',
        participants: [{ id: reviewer, name: 'Reviewer C' }],
        issues: [],
        requiredAt: 'before_node',
        configuration: {
            revision: 'hash',
            scope: 'current_round',
            mode: 'inherit',
            selectedIds: [],
            choices: [{ id: reviewer, name: 'Reviewer C' }],
            multiple: false,
            canEdit: true
        }
    })
const graph = () =>
    pipelineGraphSchema.parse({ ...createPipelinePreview(), permissions: { canEdit: true, canManage: true } })
let container: HTMLDivElement, root: Root
beforeAll(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }))
beforeEach(() => {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    jest.mocked(request)
        .mockReset()
        .mockResolvedValue({ success: true, data: { accepted: true } })
})
afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
})
async function click(text: string) {
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === text)!
    expect(button).toBeDefined()
    await act(async () => button.click())
}
async function reason(value: string) {
    const field = container.querySelector('textarea')!
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
        field.dispatchEvent(new Event('input', { bubbles: true }))
    })
}
it('renders type, source, named accounts and unavailable states without relying on color', () => {
    for (const state of ['ready', 'missing', 'invalid', 'unknown'] as const) {
        const html = renderToStaticMarkup(<ParticipantSummary item={{ ...item(), state }} locale="zh_Hans" />)
        expect(html).toContain('人工')
        expect(html).toContain('Reviewer C')
        expect(html).toContain('来源')
    }
})
it('blocks only an active selected node, not a later or excluded branch', () => {
    const target = graph(),
        role = { ...item(), state: 'missing' as const },
        node = target.nodes.find((n) => n.projection.nodeKey === 'analysis')!
    expect(participantBlocked(target, role)).toBe(true)
    node.projection.state.lifecycle = 'pending'
    expect(participantBlocked(target, role)).toBe(false)
    node.projection.state.lifecycle = 'active'
    node.projection.state.applicability = 'excluded'
    expect(participantBlocked(target, role)).toBe(false)
})
it('keeps negative business outcomes separate from completed execution and shows the actual actor', () => {
    const html = renderToStaticMarkup(
        <BusinessResult
            result={{
                nodeKey: 'evaluation',
                status: 'negative',
                label: '评测未通过',
                description: '执行已完成',
                actor: { id: reviewer, name: 'Reviewer C', available: true }
            }}
            locale="zh_Hans"
        />
    )
    expect(html).toContain('评测未通过')
    expect(html).toContain('执行已完成')
    expect(html).toContain('实际处理人')
})
it('does not offer a save action to an observer or for a completed responsibility', async () => {
    await act(async () =>
        root.render(
            <ParticipantConfiguration
                graph={{ ...graph(), permissions: { canEdit: false, canManage: false } }}
                items={[item()]}
                locale="zh_Hans"
                reload={async () => {}}
            />
        )
    )
    expect(container.textContent).toContain('需要项目管理权限')
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === '配置负责人')).toBe(false)
})
it('validates the reason, sends a revision and stable retry key, and never sends an approval action', async () => {
    const reload = jest.fn(async () => undefined)
    await act(async () =>
        root.render(<ParticipantConfiguration graph={graph()} items={[item()]} locale="zh_Hans" reload={reload} />)
    )
    await click('配置负责人')
    await click('保存配置')
    expect(request).not.toHaveBeenCalled()
    await reason('Restore the inherited reviewer')
    jest.mocked(request).mockRejectedValueOnce(new Error('temporary'))
    await click('保存配置')
    await click('保存配置')
    expect(request).toHaveBeenCalledTimes(2)
    expect(jest.mocked(request).mock.calls[0]).toEqual(jest.mocked(request).mock.calls[1])
    expect(jest.mocked(request).mock.calls[0][1]).toMatchObject({
        actionKey: 'pipeline-participant-configure',
        input: { expectedRevision: 'hash', mode: 'inherit', userIds: [] }
    })
    expect(reload).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('未执行审批或发布')
})
it('keeps configured identities wide enough while the workflow is zoomed out', () => {
    const target = graph(),
        normal = pipelineLayout(target, ''),
        scale = 0.37
    const readable = pipelineLayout(target, '', 180 / scale, 152 / scale)
    expect(readable.headers[0].x * scale).toBeCloseTo(180)
    expect(readable.rows.every((row) => row.height * scale >= 152)).toBe(true)
    expect(readable.positions.size).toBe(normal.positions.size)
})
it('combines identical reviewers on a lane while preserving separate responsibilities in its editor', () => {
    const target = graph()
    target.definition.lanes[0].roleKey = 'reviewer'
    target.responsibilities = {
        participants: [item(), { ...item(), key: 'publication', nodeKeys: ['publish'] }],
        results: []
    }
    expect(compactLaneParticipants(target, target.definition.lanes[0].key)).toHaveLength(1)
    expect(target.responsibilities.participants).toHaveLength(2)
})

it('does not report historical, optional or finished responsibility gaps as current blockers', () => {
    const target = graph(),
        role = { ...item(), state: 'unknown' as const }
    expect(participantNeedsAttention(target, role)).toBe(true)
    expect(participantNeedsAttention({ ...target, historical: true }, role)).toBe(false)
    expect(participantBlocked(target, { ...role, requiredAt: 'optional' })).toBe(false)
    const node = target.nodes.find((n) => n.projection.nodeKey === 'analysis')!
    node.projection.state.lifecycle = 'completed'
    expect(participantNeedsAttention(target, role)).toBe(false)
})

it.each(['round', 'instance', 'revision', 'permission', 'closed', 'history'])(
    'refuses to save an open draft when its %s changes',
    async (change) => {
        const target = graph(),
            reload = jest.fn(async () => undefined)
        let role = item()
        const render = async () =>
            act(async () =>
                root.render(<ParticipantConfiguration graph={target} items={[role]} locale="zh_Hans" reload={reload} />)
            )
        await render()
        await click('配置负责人')
        await reason('Change owner')
        if (change === 'round') target.roundId = '22222222-2222-4222-8222-222222222222'
        if (change === 'instance') target.instance = { ...target.instance, id: 'new-instance' }
        if (change === 'revision')
            role = { ...role, configuration: { ...role.configuration!, revision: 'new-revision' } }
        if (change === 'permission') target.permissions.canManage = false
        if (change === 'closed') role = { ...role, configuration: { ...role.configuration!, canEdit: false } }
        if (change === 'history') target.historical = true
        await render()
        expect(container.textContent).toContain('请取消并重新打开配置')
        expect(container.querySelector('button[type="submit"]')).toHaveProperty('disabled', true)
        await act(async () =>
            container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        )
        expect(request).not.toHaveBeenCalled()
    }
)

it('lets managers return to inheritance even when the previously selected account is unavailable', async () => {
    const role = item()
    role.configuration = {
        ...role.configuration!,
        mode: 'explicit',
        selectedIds: [reviewer],
        choices: [{ id: reviewer, name: 'Reviewer C', available: false, reason: 'Removed' }]
    }
    await act(async () =>
        root.render(
            <ParticipantConfiguration graph={graph()} items={[role]} locale="zh_Hans" reload={async () => {}} />
        )
    )
    await click('配置负责人')
    await act(async () => {
        const source = container.querySelector('select')!
        source.value = 'inherit'
        source.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await reason('Restore domain policy')
    await click('保存配置')
    expect(request).toHaveBeenCalledWith(
        'executeAction',
        expect.objectContaining({
            input: expect.objectContaining({ mode: 'inherit', userIds: [] })
        })
    )
})

it('prevents concurrent submissions and keeps an accepted save separate from refresh failure', async () => {
    let resolve!: (value: unknown) => void
    jest.mocked(request).mockImplementationOnce(
        () =>
            new Promise((done) => {
                resolve = done
            })
    )
    const reload = jest.fn().mockRejectedValueOnce(new Error('refresh failed')).mockResolvedValue(undefined)
    await act(async () =>
        root.render(<ParticipantConfiguration graph={graph()} items={[item()]} locale="zh_Hans" reload={reload} />)
    )
    await click('配置负责人')
    await reason('Assign responsibility')
    const form = container.querySelector('form')!
    await act(async () => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(request).toHaveBeenCalledTimes(1)
    expect(container.querySelector('textarea')).toHaveProperty('disabled', true)
    await act(async () => resolve({ success: true, data: { accepted: true } }))
    expect(container.querySelector('form')).toBeNull()
    expect(container.textContent).toContain('配置已保存，但未能刷新')
    await click('重新检查')
    expect(reload).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('配置已保存，但未能刷新')
})

it('keeps human responsibility lanes visible instead of folding their gates into Assistant work', () => {
    const target = graph()
    target.responsibilities = { participants: [{ ...item(), nodeKeys: ['approval'] }], results: [] }
    const layout = pipelineLayout(target, '')
    const approval = target.nodes.find((n) => n.projection.nodeKey === 'approval')!
    const row = layout.rows.find((row) => row.key === approval.projection.laneKey)!
    expect(row).toBeDefined()
    const position = layout.positions.get(approval.projection.key)!
    expect(position.y).toBeGreaterThanOrEqual(row.y)
    expect(position.y).toBeLessThan(row.y + row.height)
})

it('fits readable identities without a zoom feedback loop or hidden human lanes', () => {
    const target = graph()
    target.responsibilities = { participants: [item()], results: [] }
    const scale = fitReadablePipeline(target, '', 1000, 400)
    const layout = readablePipelineLayout(target, '', scale)
    expect(layout.height * scale).toBeLessThanOrEqual(400)
    expect(layout.width * scale).toBeLessThanOrEqual(1000)
    expect(layout.rows.every((row) => row.height * scale >= 152)).toBe(true)
    expect(fitReadablePipeline(target, '', 1000, 400)).toBe(scale)
})
