import { Logger } from '@nestjs/common'
import { ChatMessageEventTypeEnum } from '@xpert-ai/contracts'
import { Subscriber } from 'rxjs'
import { createMapStreamEvents } from './agent'
import { presentToolChangeSummary, toolErrorEvent } from './tool-presentation'

jest.mock('../shared', () => ({ AgentStateAnnotation: { State: {} }, createTextChunk: jest.fn() }))

function capture() {
    const next = jest.fn()
    const observer = new Subscriber({ next, error: jest.fn(), complete: jest.fn() })
    const map = createMapStreamEvents(new Logger(), observer, { unmutes: [], language: 'zh-Hans' })
    return { map, row: () => next.mock.lastCall[0].data.data.data }
}

const toolName = 'datax_semantic_workbench_add_cube'
const changeSummary = '创建销售 Cube'
const input = { cubeName: 'Sales', changeSummary }

describe('tool activity titles', () => {
    it.each([input, { input: JSON.stringify(input) }])(
        'uses the agent summary on start while omitting it from input',
        (args) => {
            const { map, row } = capture()
            map({ event: 'on_tool_start', name: toolName, data: { id: 'call', input: args }, metadata: {}, tags: [] })
            expect(row()).toMatchObject({
                tool: toolName,
                title: changeSummary,
                input: { cubeName: 'Sales' },
                status: 'running'
            })
            expect(row().input).not.toHaveProperty('changeSummary')
            expect(input.changeSummary).toBe(changeSummary)
        }
    )

    it('prefers the registered localized title over the summary', () => {
        const { map, row } = capture()
        map({
            event: 'on_tool_start',
            name: toolName,
            data: { id: 'call', input },
            tags: [],
            metadata: { toolName: { zh_Hans: '添加 Cube', en_US: 'Add Cube' } }
        })
        expect(row().title).toBe('添加 Cube')
    })

    it('does not overwrite a summary with metadata that only repeats the tool name on completion', () => {
        const { map, row } = capture()
        const event = { name: toolName, tags: [], metadata: { toolName } }
        map({ ...event, event: 'on_tool_start', data: { id: 'call', input } })
        const start = row()
        map({ ...event, event: 'on_tool_end', data: { id: 'call', output: 'Saved' } })
        expect({ ...start, ...row() }).toMatchObject({ title: changeSummary, status: 'success' })
    })

    it('preserves the summary for schema failures before a start event', () => {
        const { map, row } = capture()
        map({
            event: 'on_custom_event',
            name: ChatMessageEventTypeEnum.ON_TOOL_ERROR,
            tags: [],
            metadata: { toolName: 'Parent workflow' },
            data: toolErrorEvent({ id: 'call', name: toolName, args: input }, 'Invalid schema')
        })
        expect(row()).toMatchObject({ tool: toolName, title: changeSummary, status: 'fail', error: 'Invalid schema' })
        expect(row()).not.toHaveProperty('input')
    })

    it('uses the summary on a custom tool message that only repeats the tool name', () => {
        const { map, row } = capture()
        map({
            event: 'on_custom_event',
            name: ChatMessageEventTypeEnum.ON_TOOL_MESSAGE,
            tags: [],
            metadata: {},
            data: { id: 'call', category: 'Tool', tool: toolName, title: toolName, input, status: 'success' }
        })
        expect(row()).toMatchObject({ title: changeSummary, input: { cubeName: 'Sales' }, status: 'success' })
        expect(row().input).not.toHaveProperty('changeSummary')
    })

    it('does not publish a summary excluded by a declared public projection', () => {
        const { map, row } = capture()
        map({
            event: 'on_tool_start',
            name: toolName,
            tags: [],
            data: { id: 'call', input },
            metadata: { publicToolPresentation: { tool: toolName, input: () => ({ cubeName: 'Sales' }) } }
        })
        expect(row().title).toBe(toolName)
        expect(JSON.stringify(row())).not.toContain(changeSummary)
    })

    it.each([undefined, null, '', 42, { changeSummary: 42 }, { changeSummary: '  ' }])(
        'ignores malformed or empty input %p',
        (args) => expect(presentToolChangeSummary(undefined, args)).toBeUndefined()
    )

    it('redacts credentials from a summary', () => {
        expect(
            presentToolChangeSummary(undefined, { changeSummary: 'Save Authorization: Bearer secret-value' })
        ).not.toContain('secret-value')
    })
})
