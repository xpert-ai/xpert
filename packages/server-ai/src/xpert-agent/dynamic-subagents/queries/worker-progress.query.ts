/** Read the display-safe activity for a child on an authorized thread. */
export class WorkerProgressQuery {
    constructor(
        readonly id: string,
        readonly threadId: string,
        readonly restricted: boolean,
        readonly page?: { after: number; limit: number; latest?: boolean }
    ) {}
}
