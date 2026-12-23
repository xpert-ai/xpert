import type { IXpertProjectTask, IXpertProjectTaskExecution } from '@xpert-ai/contracts'

// A project reader may see the attempt without being the principal who ran it.
// Only the full graph verifies both owners. Other projections omit the new fields.
export function projectTaskExecutionForReader<T extends IXpertProjectTaskExecution>(
    attempt: T,
    kind: IXpertProjectTask['controlKind'],
    readerId?: string,
    executorId?: string
): T {
    if (kind === 'ordinary' || kind === 'provider' || attempt.invocationId) return attempt
    if (readerId && readerId === attempt.createdById && readerId === executorId) return attempt
    if (!attempt.agentKey && !attempt.threadId) return attempt
    const view = { ...attempt }
    delete view.agentKey
    delete view.threadId
    return view
}
