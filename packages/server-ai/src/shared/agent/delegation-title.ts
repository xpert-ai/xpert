import z from 'zod'

/** Opt-in display text only. Never derive it from the prompt, tool arguments or result. */
export const delegationTitle = z
    .string()
    .max(120)
    .nullish()
    .describe(
        'Short public task title, e.g. a chapter or deliverable name. Use the supplied taskTitle when present. Omit prompts, identifiers, personal data and secrets.'
    )

export function publicTaskTitle(value: unknown): string | undefined {
    if (typeof value !== 'string' || value.length > 120 || /[\p{Cc}\p{Cf}]/u.test(value)) return
    return value.trim().replace(/\s+/g, ' ') || undefined
}

/** A configured parameter with the same name is business input and must stay private. */
export function delegationDisplay(args: unknown, parameters?: readonly { name?: string }[]) {
    if (parameters?.some((p) => p.name === 'taskTitle') || !args || typeof args !== 'object' || !('taskTitle' in args))
        return {}
    const taskTitle = publicTaskTitle(args.taskTitle)
    return taskTitle ? { taskTitle } : {}
}

/** Keep display-only arguments out of the delegated task and its prompt. */
export function delegationInput<T extends Record<string, unknown>>(
    args: T,
    parameters?: readonly { name?: string }[]
): T {
    if (!args || !('taskTitle' in args) || parameters?.some((p) => p.name === 'taskTitle')) return args
    const clean = { ...args }
    delete clean.taskTitle
    return clean
}
