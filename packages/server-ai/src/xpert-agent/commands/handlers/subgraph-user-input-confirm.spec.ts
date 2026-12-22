import { AIMessage } from '@langchain/core/messages'
import { Command } from '@langchain/langgraph'
import type { HITLRequest } from '@xpert-ai/chatkit-types'
import { RequestUserInputMiddleware } from '../../../xpert-middleware/request-user-input/request-user-input.middleware'
import { createInputGraphFixture, config, input } from './subgraph-input.test-fixture'

const plan = '# Deployment\n\nReview the draft.'
const content = '<proposed_plan>\n' + plan + '\n</proposed_plan>'
const call = { name: 'confirm_plan', id: 'confirmation-1', args: {} }

async function propose(text = content, planMode = true, calls = [call]) {
    const fixture = createInputGraphFixture({
        middlewareStrategy: new RequestUserInputMiddleware()
    })
    fixture.model
        .mockResolvedValueOnce(new AIMessage({ content: text, tool_calls: calls }))
        .mockResolvedValue(new AIMessage('Done'))
    const graph = await fixture.compile({ inputMessageId: 'draft-1' })
    await graph.invoke({ ...input('plan'), human: { input: 'plan', planMode } }, config)
    const snapshot = await graph.getState(config)
    const pending = snapshot.tasks.flatMap((task) => task.interrupts).map((item) => item.value as HITLRequest)
    const result = () => {
        const output = fixture.requests[1]?.find((message) => message.getType() === 'tool')
        if (typeof output?.content !== 'string') throw new Error('Missing decision result')
        return JSON.parse(output.content)
    }
    return { graph, pending, result }
}

describe('plan approval in the compiled Agent graph', () => {
    it.each(['approve', 'reject'])('waits for one native HITL %s decision', async (type) => {
        const { graph, pending, result } = await propose()
        expect(pending).toEqual([
            {
                toolCallId: expect.any(String),
                actionRequests: [{ name: 'confirm_plan', args: {}, description: plan }],
                reviewConfigs: [{ actionName: 'confirm_plan', allowedDecisions: ['approve', 'reject'] }]
            }
        ])
        await graph.invoke(
            new Command({ resume: { toolCallId: pending[0].toolCallId, decisions: [{ type }] } }),
            config
        )
        expect(result()).toEqual({ approved: type === 'approve', executed: false })
        expect((await graph.getState(config)).next).toEqual([])
    })

    it('does not open an approval for parallel tool calls', async () => {
        const { pending, result } = await propose(content, true, [call, { ...call, id: 'confirmation-2' }])
        expect(pending).toHaveLength(0)
        expect(result()).toMatchObject({ code: 'PLAN_REQUIRED', approved: false })
    })

    it.each([
        ['', true],
        [content, false],
        [content.slice(0, -1), true],
        [content + '\n' + content, true],
        ['<proposed_plan>\n# Heading only\n</proposed_plan>', true]
    ] as const)('returns a correctable result without a panel (%#)', async (text, mode) => {
        const { pending, result } = await propose(text, mode)
        expect(pending).toHaveLength(0)
        expect(result()).toMatchObject({ code: 'PLAN_REQUIRED', approved: false, presentedToUser: false })
    })

    it.each(['omit', 'replace', 'edit', 'duplicate', 'other draft'])(
        'does not accept an unverified answer (%s)',
        async (mode) => {
            const { graph, pending, result } = await propose()
            const id = pending[0].toolCallId
            const toolCallId =
                mode === 'omit'
                    ? undefined
                    : mode === 'replace'
                      ? 'wrong'
                      : mode === 'other draft'
                        ? (await propose(content.replace('draft', 'report'))).pending[0].toolCallId
                        : id
            const decisions =
                mode === 'duplicate'
                    ? [{ type: 'approve' }, { type: 'reject' }]
                    : [{ type: mode === 'edit' ? 'edit' : 'approve' }]
            await graph.invoke(new Command({ resume: { toolCallId, decisions } }), config)
            expect(result()).toEqual({ code: 'PLAN_DECISION_UNVERIFIED', approved: false, executed: false })
        }
    )
})
