import { AIMessage } from '@langchain/core/messages'
import { Command } from '@langchain/langgraph'
import type { HITLRequest } from '@xpert-ai/chatkit-types'
import { PlanModeMiddleware } from '../../../xpert-middleware/plan-mode/plan-mode.middleware'
import { createInputGraphFixture, config, input } from './subgraph-input.test-fixture'

const plan = '# Deployment\n\nReview the draft.'
const content = '<proposed_plan>\n' + plan + '\n</proposed_plan>'
const call = { name: 'confirm_plan', id: 'confirmation-1', args: {} }

async function propose(text = content, planMode = true, calls = [call]) {
    const fixture = createInputGraphFixture({
        middlewareStrategy: new PlanModeMiddleware()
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
    const status = () => {
        const message = fixture.requests[1]?.find((item) => item.getType() === 'tool')
        return message && 'status' in message ? message.status : undefined
    }
    const prompt = () => fixture.requests[1]?.find((item) => item.getType() === 'system')?.content
    return { graph, pending, result, prompt, status, fixture }
}

describe('plan approval in the compiled Agent graph', () => {
    it.each(['approve', 'reject'])('waits for one native HITL %s decision', async (type) => {
        const { graph, pending, result, prompt, status } = await propose()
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
        expect(result()).toEqual({
            approved: type === 'approve',
            executed: false,
            next: expect.stringContaining(type === 'approve' ? 'Approval is complete' : 'Stop without implementing')
        })
        expect((await graph.getState(config)).next).toEqual([])
        expect(status()).toBe('success')
        expect(prompt()).toContain(type === 'approve' ? 'user approved' : 'user rejected')
        if (type === 'approve') expect(prompt()).toContain('Deliver the requested result directly')
        expect(prompt()).not.toContain('<proposed_plan>')
    })

    it('never requests a second approval for an already reviewed turn', async () => {
        const { graph, pending, fixture } = await propose()
        fixture.model.mockResolvedValueOnce(new AIMessage({ content, tool_calls: [{ ...call, id: 'duplicate' }] }))
        await graph.invoke(
            new Command({ resume: { toolCallId: pending[0].toolCallId, decisions: [{ type: 'approve' }] } }),
            config
        )
        const outputs = fixture.requests[2].filter((message) => message.getType() === 'tool')
        expect(outputs.at(-1)?.content).toContain('PLAN_ALREADY_REVIEWED')
        expect((await graph.getState(config)).next).toEqual([])
        expect(fixture.bindTools).toHaveBeenCalledTimes(1)
    })

    it('describes the empty arguments and provides a complete correction, then resumes after one real decision', async () => {
        const fixture = createInputGraphFixture({ middlewareStrategy: new PlanModeMiddleware() })
        fixture.model
            .mockResolvedValueOnce(new AIMessage({ content: 'Preface\n' + content, tool_calls: [call] }))
            .mockResolvedValueOnce(new AIMessage({ content, tool_calls: [{ ...call, id: 'corrected' }] }))
            .mockResolvedValueOnce(new AIMessage('Delivered'))
        const graph = await fixture.compile({ inputMessageId: 'one-request' })
        await graph.invoke({ ...input('plan'), human: { input: 'plan', planMode: true } }, config)
        const failed = fixture.requests[1].find((item) => item.getType() === 'tool')
        if (typeof failed?.content !== 'string') throw new Error('Missing correction')
        const correction = JSON.parse(failed.content)
        expect(correction).toMatchObject({ code: 'PLAN_REQUIRED', presentedToUser: false, executed: false })
        expect(correction.reason).toContain('<proposed_plan>')
        expect(fixture.bindTools.mock.calls[0][0]).toContainEqual(
            expect.objectContaining({ description: expect.stringContaining('exactly {}') })
        )
        const pending = (await graph.getState(config)).tasks.flatMap((task) => task.interrupts)
        expect(pending).toHaveLength(1)
        const { toolCallId } = pending[0].value as HITLRequest
        await graph.invoke(new Command({ resume: { toolCallId, decisions: [{ type: 'approve' }] } }), config)
        const resumed = fixture.requests[2]
        expect(resumed.at(-1)?.content).toContain('Approval is complete')
        expect(resumed.find((item) => item.getType() === 'system')?.content).not.toContain('<proposed_plan>')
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
            const { graph, pending, result, prompt, status } = await propose()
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
            expect(status()).toBe('error')
            expect(prompt()).toContain('could not be verified')
            expect(prompt()).not.toContain('<proposed_plan>')
            expect(result()).toEqual({
                code: 'PLAN_DECISION_UNVERIFIED',
                approved: false,
                executed: false,
                next: expect.stringContaining('Stop without implementing')
            })
        }
    )
})
