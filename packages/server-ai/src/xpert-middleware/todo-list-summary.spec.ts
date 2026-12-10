import { getWriteTodosTaskSummary, MAX_WRITE_TODOS_TASK_SUMMARY_BYTES } from './todo-list-summary'

describe('getWriteTodosTaskSummary', () => {
    it('projects valid write_todos items beyond preview limits and strips unknown properties', () => {
        const updatedAt = new Date('2026-12-10T01:14:58.020Z')
        const todos = Array.from({ length: 6 }, (_, index) => ({
            content: `  Step ${index + 1}  `,
            status: index === 0 ? 'completed' : index === 1 ? 'in_progress' : 'pending',
            extra: 'drop-me'
        }))

        const summary = getWriteTodosTaskSummary({
            toolName: 'write_todos',
            toolCallId: ' call-1 ',
            title: ' write_todos ',
            input: { todos, secret: 'drop-me' },
            updatedAt
        })

        expect(summary).toEqual({
            version: 1,
            todos: {
                componentId: 'call-1',
                title: 'write_todos',
                items: todos.map((item, index) => ({
                    id: `todo-${index + 1}`,
                    content: `Step ${index + 1}`,
                    status: item.status
                })),
                updatedAt: '2026-12-10T01:14:58.020Z'
            }
        })
        expect(JSON.stringify(summary)).not.toContain('drop-me')
    })

    it('preserves explicit empty todos lists for clearing state', () => {
        expect(
            getWriteTodosTaskSummary({
                toolName: 'write_todos',
                toolCallId: 'call-clear',
                input: { todos: [] },
                updatedAt: '2026-12-10T01:16:00.000Z'
            })
        ).toEqual({
            version: 1,
            todos: {
                componentId: 'call-clear',
                items: [],
                updatedAt: '2026-12-10T01:16:00.000Z'
            }
        })
    })

    it('returns undefined for unrelated tools, blank IDs, or malformed payloads', () => {
        expect(
            getWriteTodosTaskSummary({
                toolName: 'other_tool',
                toolCallId: 'call-1',
                input: { todos: [] }
            })
        ).toBeUndefined()
        expect(
            getWriteTodosTaskSummary({
                toolName: 'write_todos',
                toolCallId: '   ',
                input: { todos: [] }
            })
        ).toBeUndefined()

        for (const input of [
            undefined,
            null,
            {},
            { todos: 'not-an-array' },
            { todos: [{}] },
            { todos: [{ content: '   ', status: 'pending' }] },
            { todos: [{ content: 'Step 1', status: 'doing' }] },
            {
                todos: [
                    { content: 'Valid', status: 'pending' },
                    { content: 'Invalid', status: 'cancelled' }
                ]
            }
        ]) {
            expect(
                getWriteTodosTaskSummary({
                    toolName: 'write_todos',
                    toolCallId: 'call-1',
                    input
                })
            ).toBeUndefined()
        }
    })

    it('returns undefined when serialized contribution exceeds MAX_WRITE_TODOS_TASK_SUMMARY_BYTES', () => {
        expect(
            getWriteTodosTaskSummary({
                toolName: 'write_todos',
                toolCallId: 'call-large',
                input: {
                    todos: [{ content: 'x'.repeat(MAX_WRITE_TODOS_TASK_SUMMARY_BYTES), status: 'pending' }]
                }
            })
        ).toBeUndefined()
    })
})
