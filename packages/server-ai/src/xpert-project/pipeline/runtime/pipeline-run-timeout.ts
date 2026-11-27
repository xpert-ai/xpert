/**
 * A run expires at its configured wall-clock deadline, measured from creation and including approval waits.
 * An omitted timeout leaves the run without a deadline.
 */
export function pipelineRunTimedOut(createdAt: Date, now: Date, timeoutMinutes: number | undefined): boolean {
    const elapsedMinutes = (now.getTime() - createdAt.getTime()) / 60_000
    return timeoutMinutes !== undefined && elapsedMinutes >= timeoutMinutes
}
