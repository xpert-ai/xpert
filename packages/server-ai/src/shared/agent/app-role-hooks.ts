// Invariants: check before a middleware can short-circuit and on each actual hand-off.
// Preserve one logical call ID across attempts. A late rejection cannot undo work
// that reached a tool. Errors, interrupts and cancellation retain native semantics.
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import { ToolMessage } from '@langchain/core/messages'
import { t } from 'i18next'
import { Logger } from '@nestjs/common'
import { ChatMessageEventTypeEnum } from '@xpert-ai/contracts'
import type { AgentBuiltInState, ToolCallHandler, ToolCallRequest, WrapToolCallHook } from '@xpert-ai/plugin-sdk'
import { toolErrorEvent } from '../../xpert-agent/tool-presentation'
import { type AppToolDenial, checkAppTool, managedAppTool, toolOperation } from './app-role-tools'

type Request = ToolCallRequest<AgentBuiltInState>
const logger = new Logger('AppRoleHooks')
const deniedCounts = new WeakMap<object, Map<AppToolDenial, number>>()

const reasons: Record<AppToolDenial, string> = {
    INVALID_BINDING: 'The tool definition does not match its registered binding.',
    CALL_CHANGED: 'The registered tool, operation or call identity changed.',
    OPERATION_NOT_GRANTED: 'This operation is outside the permitted tool definition.',
    AUTHORIZATION_CHANGED: 'The original appointment, provider or operation grant is no longer valid.'
}

function snapshot(request: Request): Request {
    return { ...request, toolCall: structuredClone(request.toolCall) }
}

/** Compose the optional business hook inside the mandatory host admission hook. */
export async function runToolCall(request: Request, wrap: WrapToolCallHook | undefined, invoke: ToolCallHandler) {
    const tool = request.tool
    if (!managedAppTool(tool)) return wrap ? wrap(request, invoke) : invoke(request)
    const original = snapshot(request)
    const { name, id, args } = original.toolCall
    const op = toolOperation(args)
    const reject = (code: AppToolDenial) =>
        new ToolMessage({
            name,
            tool_call_id: id,
            status: 'error',
            content: JSON.stringify({
                error: 'APP_TOOL_NOT_AUTHORIZED',
                code,
                executed: false,
                retryable: false,
                reason:
                    reasons[code] +
                    ' Changing business parameters will not grant access. Use another authorized operation or explain the missing evidence.'
            })
        })
    const failure = async (code: AppToolDenial) => {
        const counts = deniedCounts.get(tool) ?? new Map<AppToolDenial, number>()
        deniedCounts.set(tool, counts)
        const count = 1 + (counts.get(code) ?? 0)
        counts.set(code, count)
        if ((count & (count - 1)) === 0) logger.warn({ code, tool: name, rejected: count })
        await dispatchCustomEvent(
            ChatMessageEventTypeEnum.ON_TOOL_ERROR,
            toolErrorEvent(
                { type: 'tool_call', name, id, args: {} },
                t('server-ai:Error.TemplateOperationDenied') || 'Tool access denied. The operation was not executed.'
            )
        )
        return reject(code)
    }
    const blocked = await checkAppTool(tool, name, args)
    if (blocked) return failure(blocked)
    if (!wrap) return invoke(original)

    let denial: AppToolDenial | undefined
    let attempted = false
    let actual: Awaited<ReturnType<ToolCallHandler>> | undefined
    const result = await wrap(snapshot(original), async (latest) => {
        const final = snapshot(latest)
        if (
            tool !== final.tool ||
            name !== final.toolCall.name ||
            id !== final.toolCall.id ||
            op !== toolOperation(final.toolCall.args)
        )
            denial = 'CALL_CHANGED'
        if (!denial) {
            const reason = await checkAppTool(tool, name, final.toolCall.args)
            if (reason) denial = reason
        }
        if (denial) return reject(denial)
        attempted = true
        actual = await invoke(final)
        return actual
    })
    if (denial && !attempted) return failure(denial)
    return denial && actual ? actual : result
}
