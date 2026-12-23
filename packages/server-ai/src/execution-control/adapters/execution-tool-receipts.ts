import { BaseCallbackHandler } from '@langchain/core/callbacks/base'
import { Logger } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { currentRunWriter, withRunWriter } from '../../chat-conversation/thread-run-writer'
import { ExecutionControlStore } from '../execution-control.store'

const logger = new Logger('ExecutionToolReceipts')
const key = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 16)

function trace(
    phase: 'admitted' | 'admission_unconfirmed' | 'end_callback' | 'error_callback' | 'settlement_unconfirmed',
    executionId: string,
    runId: string
) {
    // A callback is an observation, never evidence that the domain write was accepted.
    try {
        const entry = { event: 'execution.tool_receipt', phase, executionKey: key(executionId), workKey: key(runId) }
        if (phase === 'admission_unconfirmed' || phase === 'settlement_unconfirmed') logger.warn(entry)
        else logger.debug(entry)
    } catch {
        // Diagnostics must never prevent admission, settlement or propagation of the original error.
    }
}

/** StructuredTool callbacks surround _call itself, unlike Runnable's abortable promise wrapper. */
export function executionToolReceipts(
    store: ExecutionControlStore,
    executionId: string,
    writer = currentRunWriter()
): BaseCallbackHandler {
    const admitted = new Map<string, string>()
    const settle = async (runId: string, phase: 'end_callback' | 'error_callback') => {
        const owner = admitted.get(runId)
        if (!owner) return
        trace(phase, owner, runId)
        try {
            await store.settle(owner, runId)
            admitted.delete(runId)
        } catch (error) {
            trace('settlement_unconfirmed', owner, runId)
            throw error
        }
    }
    const handler = BaseCallbackHandler.fromMethods({
        handleToolStart: async (_tool, _input, runId, _parent, _tags, metadata) => {
            const owner = typeof metadata?.executionId === 'string' ? metadata.executionId : executionId
            try {
                await withRunWriter(writer, () => store.admit(owner, runId, executionId))
                admitted.set(runId, owner)
                trace('admitted', owner, runId)
            } catch (error) {
                trace('admission_unconfirmed', owner, runId)
                throw error
            }
        },
        handleToolEnd: async (_output, runId) => settle(runId, 'end_callback'),
        handleToolError: async (_error, runId) => settle(runId, 'error_callback')
    })
    handler.raiseError = true
    handler.awaitHandlers = true
    return handler
}
