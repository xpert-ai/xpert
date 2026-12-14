import { isAIMessage, isBaseMessage } from '@langchain/core/messages'
import type { LLMResult } from '@langchain/core/outputs'
import { BaseCallbackHandler } from '@langchain/core/callbacks/base'
import type { AgentActivityRecorder } from '@xpert-ai/plugin-sdk'
import type { ExecutionActivityItem } from '@xpert-ai/contracts'

// Do not persist raw model prompts, tool arguments, results, callback metadata or reasoning.
export class WorkerActivity extends BaseCallbackHandler {
    name = 'worker-activity'
    private chain = Promise.resolve()
    private gap = false
    private tools = new Map<string, string>()
    constructor(private readonly recorder: AgentActivityRecorder) {
        super()
    }
    private append(item: ExecutionActivityItem) {
        this.chain = this.chain
            .then(async () => {
                await this.recorder.append({ items: [item] })
            })
            .catch(() => {
                this.gap = true
            })
        return this.chain
    }
    handleLLMEnd(output: LLMResult, id: string) {
        const first = output.generations[0]?.[0]
        if (
            !first ||
            !('message' in first) ||
            !isBaseMessage(first.message) ||
            !isAIMessage(first.message) ||
            !first.message.tool_calls?.length
        )
            return
        const text = first.message.text
        if (text.trim()) return this.append({ id, content: { kind: 'message', text: text.slice(0, 65536) } })
    }
    handleToolStart(
        tool: { id: string[] },
        _input: string,
        id: string,
        _parent?: string,
        _tags?: string[],
        _metadata?: Record<string, unknown>,
        runName?: string
    ) {
        const name = (runName ?? tool.id.at(-1))?.slice(0, 256) ?? 'Tool'
        this.tools.set(id, name)
        return this.append({ id, content: { kind: 'tool', name, status: 'running' } })
    }
    handleToolEnd(_output: unknown, id: string) {
        return this.endTool(id, 'succeeded')
    }
    handleToolError(_error: unknown, id: string) {
        return this.endTool(id, 'failed')
    }
    private endTool(id: string, status: 'succeeded' | 'failed') {
        const name = this.tools.get(id)
        this.tools.delete(id)
        return this.append({ id, content: { kind: 'tool', name, status } })
    }
    async finish(text?: string) {
        if (text) await this.append({ id: 'answer', content: { kind: 'message', text: text.slice(0, 65536) } })
        await this.chain
        await this.recorder.append({
            items: [],
            complete: true,
            gaps: this.gap ? ['storage_unavailable'] : text?.length > 65536 ? ['capture_limit'] : []
        })
    }
}
