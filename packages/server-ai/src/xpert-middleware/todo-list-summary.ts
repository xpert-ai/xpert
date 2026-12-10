import type { ChatTaskSummaryTodos, TChatTaskSummaryContribution } from '@xpert-ai/contracts'

/** Matches the public tool payload budget enforced by isPublicToolValue in tool-presentation.ts. */
export const MAX_WRITE_TODOS_TASK_SUMMARY_BYTES = 32_768

type TodoCandidate = {
    content?: unknown
    status?: unknown
}

type TodoInputCandidate = {
    todos?: unknown
}

function isObjectValue(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

function isTodoStatus(value: unknown): value is ChatTaskSummaryTodos['items'][number]['status'] {
    return value === 'pending' || value === 'in_progress' || value === 'completed'
}

function toIsoString(value: Date | string | undefined): string | undefined {
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? undefined : value.toISOString()
    }
    return readString(value)
}

/** Build a canonical taskSummary contribution from already-redacted write_todos input before preview truncation. */
export function getWriteTodosTaskSummary({
    toolName,
    toolCallId,
    title,
    input,
    updatedAt
}: {
    toolName: string | undefined
    toolCallId: string
    title?: string
    input: unknown
    updatedAt?: Date | string
}): TChatTaskSummaryContribution | undefined {
    if (toolName !== 'write_todos') {
        return undefined
    }
    const componentId = readString(toolCallId)
    if (!componentId || !isObjectValue(input)) {
        return undefined
    }
    const candidate = input as TodoInputCandidate
    if (!Array.isArray(candidate.todos)) {
        return undefined
    }
    const items: ChatTaskSummaryTodos['items'] = []
    for (const [index, entry] of candidate.todos.entries()) {
        if (!isObjectValue(entry)) {
            return undefined
        }
        const todo = entry as TodoCandidate
        const content = readString(todo.content)
        if (!content || !isTodoStatus(todo.status)) {
            return undefined
        }
        items.push({ id: `todo-${index + 1}`, content, status: todo.status })
    }
    const resolvedTitle = readString(title)
    const resolvedUpdatedAt = toIsoString(updatedAt)
    const contribution: TChatTaskSummaryContribution = {
        version: 1,
        todos: {
            componentId,
            ...(resolvedTitle ? { title: resolvedTitle } : {}),
            items,
            ...(resolvedUpdatedAt ? { updatedAt: resolvedUpdatedAt } : {})
        }
    }
    if (Buffer.byteLength(JSON.stringify(contribution), 'utf8') > MAX_WRITE_TODOS_TASK_SUMMARY_BYTES) {
        return undefined
    }
    return contribution
}
