import { WorkerSummariesHandler } from './worker-summaries.handler'
import { WorkerReplyHandler } from './worker-reply.handler'
import { WorkerProgressHandler } from './worker-progress.handler'
export const QueryHandlers = [WorkerReplyHandler, WorkerProgressHandler, WorkerSummariesHandler]
