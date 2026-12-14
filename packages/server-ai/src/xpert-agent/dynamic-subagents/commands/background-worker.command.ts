/** Run an admitted worker under the scheduler’s current observation lease. */
export class RunBackgroundWorkerCommand {
    constructor(
        readonly id: string,
        readonly leaseToken: string
    ) {}
}
