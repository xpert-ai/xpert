import type { McpConsumer } from '../mcp-consumer'

/** One bounded wait per open inspector. Unsupported servers stay manual. */
export async function waitForToolChange(consumer: McpConsumer, disconnect: AbortSignal) {
    const stop = new AbortController()
    const signal = AbortSignal.any([stop.signal, disconnect, AbortSignal.timeout(25000)])
    const cleanup: Array<() => void> = []
    let notify: (changed: boolean) => void
    const result = new Promise<boolean>((resolve) => {
        notify = resolve
    })
    signal.addEventListener('abort', () => notify(false), { once: true })
    try {
        const listeners = await Promise.all(
            consumer.connection.serverNames().map(async (server) => {
                const { capabilities } = await consumer.connection.describeServer(server)
                const tools = Reflect.get(capabilities, 'tools')
                if (signal.aborted || !tools || tools.listChanged !== true) return false
                if (!consumer.connection.usesModernHttp(server)) {
                    const close = await consumer.subscriptions.onCoreNotification((event) => {
                        if (event.kind === 'tools_list_changed') notify(true)
                    }, server)
                    if (signal.aborted) close()
                    else cleanup.push(close)
                } else {
                    const events = await consumer.subscriptions.listen(
                        { taskIds: [], toolsListChanged: true },
                        signal,
                        server
                    )
                    void (async () => {
                        for await (const event of events) {
                            if (event.method === 'notifications/tools/list_changed') {
                                notify(true)
                                return
                            }
                            if (signal.aborted) return
                        }
                        notify(false)
                    })().catch(() => notify(false))
                }
                return true
            })
        )
        if (!listeners.some(Boolean) || signal.aborted) return { supported: false, changed: false }
        const changed = await result
        return { supported: changed || signal.aborted, changed }
    } finally {
        stop.abort()
        for (const dispose of cleanup) dispose()
    }
}
