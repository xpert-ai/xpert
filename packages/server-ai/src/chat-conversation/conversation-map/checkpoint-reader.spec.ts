import { checkpointChain } from './checkpoint-reader'
import { projectCheckpoint } from './checkpoint-projection'
import { checkpointQuerySchema, debugMessagesSchema } from './checkpoint.schema'

const row = (id: string, parent: string, step: number) => ({
    checkpoint_id: id,
    parent_id: parent,
    createdAt: new Date(1700000000000 + step),
    metadata: Buffer.from(JSON.stringify({ step }))
})
describe('Private execution checkpoints', () => {
    it('uses only the selected ancestry, stops at gaps and never leaks a previous turn id', () => {
        const marks = checkpointChain(
            [row('child', 'start', 2), row('fork', 'start', 1), row('start', 'old', 0)],
            'child'
        )
        expect(marks.map((m) => m.id)).toEqual(['start', 'child'])
        expect(marks[0].parent).toBeUndefined()
        expect(marks[1].parent).toBe('start')
        expect(checkpointChain([row('a', 'b', 1), row('b', 'a', 0)], 'a')).toHaveLength(2)
        expect(checkpointChain([row('fork', '', 0)], 'absent')).toEqual([])
    })
    it('never accepts a namespace or actor in a view request', () => {
        const id = 'ae97423f-d286-4928-a2e0-134df80c4a00'
        const query = {
            operation: 'traceCheckpoints',
            executionId: id,
            threadId: 'main',
            messageId: id,
            conversationId: id,
            projectId: null
        }
        expect(checkpointQuerySchema.safeParse(query).success).toBe(true)
        expect(checkpointQuerySchema.safeParse({ ...query, checkpointNs: 'other' }).success).toBe(false)
        expect(checkpointQuerySchema.safeParse({ ...query, userId: id }).success).toBe(false)
    })
    it('projects typed LangChain messages, calls and usage without hidden data', () => {
        const { values } = projectCheckpoint({
            channel_values: {
                env: { key: 'privateText' },
                __private: 'privateText',
                nested: { apiKey: 'privateText' },
                messages: [
                    {
                        lc: 1,
                        type: 'constructor',
                        id: ['langchain_core', 'messages', 'AIMessageChunk'],
                        kwargs: {
                            content: [
                                { type: 'thinking', text: 'privateText' },
                                { type: 'text', text: 'Visible' }
                            ],
                            additional_kwargs: { reasoning: 'privateText' },
                            tool_calls: [{ id: 't', name: 'stock', args: { sku: 'A17', password: 'privateText' } }],
                            usage_metadata: { total_tokens: 39, private_metadata: 'privateText' }
                        }
                    },
                    {
                        type: 'tool',
                        data: { tool_call_id: 't', content: 'Bearer privateText', artifact: 'privateText' }
                    },
                    { role: 'user', content: '<think>privateText</think>hello' }
                ],
                agent_channel: { messages: [{ type: 'system', data: { content: 'Public' } }] }
            }
        })
        expect(JSON.stringify(values)).not.toContain('privateText')
        const messages = debugMessagesSchema.parse(values.messages)
        expect(messages[0]).toMatchObject({
            role: 'ai',
            content: 'Visible',
            usage_metadata: { total_tokens: 39 },
            tool_calls: [{ name: 'stock', args: { sku: 'A17' } }]
        })
        expect(messages[1]).toMatchObject({ role: 'tool', tool_call_id: 't' })
        expect(messages[2].role).toBe('human')
        expect(values.agent_channel).toEqual({ messages: [{ role: 'system', content: 'Public' }] })
    })
    it('preserves Human messages when a JsonPlus optional name was undefined', () => {
        const { values } = projectCheckpoint({
            channel_values: {
                messages: [
                    {
                        lc: 1,
                        type: 'constructor',
                        id: ['langchain_core', 'messages', 'HumanMessage'],
                        kwargs: { content: 'Review', name: { lc: 2, type: 'undefined' } }
                    }
                ]
            }
        })
        expect(values.messages).toEqual([{ role: 'human', content: 'Review' }])
    })
    it('bounds huge arrays and strings while marking partial snapshots', () => {
        const data = projectCheckpoint({ channel_values: { notes: 'x'.repeat(80000), numbers: Array(400).fill(1) } })
        expect(data.truncated).toBe(true)
        expect(data.values.numbers).toHaveLength(300)
        expect(String(data.values.notes).length).toBeLessThan(33000)
    })
})
