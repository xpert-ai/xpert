import { projectPipelineKeySchema } from '@xpert-ai/contracts'

/** Only explicit machine codes and stack locations cross into diagnostics; messages may contain secrets. */
export function pipelineObservationError(error: unknown) {
    let response: unknown = error
    try {
        if (error && typeof error === 'object' && 'getResponse' in error && typeof error.getResponse === 'function')
            response = error.getResponse()
    } catch {
        // Keep the original failure observable even when an adapter cannot describe its response.
    }
    const parsed = projectPipelineKeySchema.safeParse(
        response && typeof response === 'object' && 'code' in response ? response.code : undefined
    )
    return {
        errorType: error instanceof Error ? error.name.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 80) : 'UnknownError',
        code: parsed.success ? parsed.data : 'PIPELINE_OBSERVATION_ERROR',
        stack: error instanceof Error ? stackLocations(error.stack) : undefined
    }
}

function stackLocations(stack?: string) {
    if (!stack) return undefined
    const locations: string[] = []
    for (const line of stack.split('\n')) {
        if (!/^\s+at\s/.test(line) || /https?:\/\//i.test(line)) continue
        const match = /(?:[\s(/\\])([\w.-]+\.[cm]?[jt]sx?:\d+:\d+)\)?$/.exec(line)
        if (match) locations.push(match[1])
        if (locations.length === 8) break
    }
    return locations.length ? locations.join('\n') : undefined
}
