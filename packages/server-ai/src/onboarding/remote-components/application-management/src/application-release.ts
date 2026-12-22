import type { PluginApplicationUpdateProgress as Receipt, PluginApplicationSetupInput } from '@xpert-ai/contracts'

export type ReleaseState = { receipt?: Receipt; loading: boolean; sending: boolean; error?: boolean }
type Transport = (key: 'update' | 'update-progress', input: object) => Promise<unknown>

function isReceipt(value: unknown): value is Receipt {
    return (
        !!value &&
        typeof value === 'object' &&
        'operationId' in value &&
        typeof value.operationId === 'string' &&
        'status' in value &&
        ['running', 'failed', 'completed'].includes(String(value.status)) &&
        'entries' in value &&
        Array.isArray(value.entries)
    )
}

// Polling only reads persisted checkpoints. A timed-out write must never be replayed by the timer.
export function watchRelease(
    target: PluginApplicationSetupInput,
    send: Transport,
    uuid: () => string,
    render: (state: ReleaseState) => void,
    completed: () => void
) {
    let current: ReleaseState = { loading: true, sending: false }
    let serial = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let live = true
    let previousId: string | undefined
    function publish(next: ReleaseState) {
        current = next
        render(next)
    }
    function accept(receipt?: Receipt) {
        const done = receipt && receipt.status === 'completed' && receipt.operationId === previousId
        previousId = receipt && receipt.status !== 'completed' ? receipt.operationId : undefined
        publish({ receipt, loading: false, sending: current.sending })
        if (done) completed()
    }
    function schedule() {
        clearTimeout(timer)
        if (current.sending || current.receipt?.status === 'running') timer = setTimeout(refresh, 2000)
    }
    async function refresh() {
        if (!live) return
        const version = ++serial
        try {
            const value = await send('update-progress', target)
            if (!live || version !== serial) return
            if (isReceipt(value)) {
                if (!current.sending || value.operationId === previousId) accept(value)
            } else if (value != null) throw new Error()
            else if (!current.sending) accept()
        } catch {
            if (!live || version !== serial) return
            publish({ ...current, loading: false, error: true })
        }
        schedule()
    }
    async function update() {
        if (!live || current.loading || current.sending || current.error) return
        const receipt = current.receipt
        const resume = !!receipt && receipt.status !== 'completed'
        const operationId = resume ? receipt.operationId : uuid()
        previousId = operationId
        serial++
        publish({ ...current, sending: true })
        schedule()
        try {
            const value = await send('update', { ...target, operationId, resume })
            if (!live) return
            if (!isReceipt(value) || value.operationId !== operationId) throw new Error()
            accept(value)
        } catch {
            if (!live) return
            publish({ ...current, error: true })
        }
        serial++
        clearTimeout(timer)
        publish({ ...current, sending: false })
        if (current.error || current.receipt?.status === 'running') await refresh()
    }
    render(current)
    void refresh()
    return {
        update,
        refresh,
        dispose: () => {
            live = false
            clearTimeout(timer)
        }
    }
}
