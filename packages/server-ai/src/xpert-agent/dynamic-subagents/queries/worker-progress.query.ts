/** Read the display-safe activity for a child on an authorized thread. */
export class WorkerProgressQuery {
    constructor(
        readonly id: string,
        readonly threadId: string,
        readonly restricted: boolean,
        readonly page?: { after: number; limit: number; latest?: boolean }
    ) {}
}

/** Latest visible revision and delivery state for an authorized thread, without task inputs. */
export class WorkerSummariesQuery {
    constructor(
        readonly ids: string[],
        readonly threadId: string,
        readonly restricted: boolean
    ) {}
}
