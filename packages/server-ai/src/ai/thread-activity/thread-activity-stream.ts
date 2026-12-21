import { activityDelta, activityIndex, type IndexedFrame } from './activity-index'
import { createHash } from 'node:crypto'
import { Observable } from 'rxjs'
import type { ThreadActivitySnapshot } from '@xpert-ai/contracts'

/** Full snapshots are recoverable from DB; event IDs are content hashes, not delta offsets. */
export function threadActivityStream(read: () => Promise<ThreadActivitySnapshot>, intervalMs = 2000, indexed = false) {
    return new Observable<{
        type: string
        id: string
        data: ThreadActivitySnapshot | ReturnType<typeof activityDelta>
    }>((subscriber) => {
        let closed = false
        let previous = ''
        let frame: IndexedFrame | undefined
        let timer: ReturnType<typeof setTimeout>
        const poll = async () => {
            try {
                const data = await read()
                if (closed) return
                const index = indexed ? activityIndex(data) : undefined
                const id = createHash('sha256')
                    .update(JSON.stringify(index ?? data))
                    .digest('hex')
                if (id !== previous) {
                    if (index) {
                        subscriber.next({ type: 'thread.index', id, data: activityDelta(index, frame) })
                        frame = { id, data: index }
                    } else subscriber.next({ type: 'thread.snapshot', id, data })
                    previous = id
                }
                if (!closed) timer = setTimeout(poll, intervalMs)
            } catch (error) {
                if (!closed) subscriber.error(error)
            }
        }
        void poll()
        return () => {
            closed = true
            clearTimeout(timer)
        }
    })
}
