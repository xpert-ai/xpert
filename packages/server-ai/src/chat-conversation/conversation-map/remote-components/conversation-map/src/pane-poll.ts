import { createContext, useContext, useLayoutEffect, useMemo } from 'react'

export const PaneVisible = createContext(true)

// Keep the pending deadline, not an active timer, while the pane is off screen.
// Reopening a pane before the next tick must not initiate a read or reset its cursor.
export function createPanePoll() {
    let visible = false
    let pending: { run: () => void; at: number } | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    function arm() {
        clearTimeout(timer)
        if (!visible || !pending) return
        timer = setTimeout(
            () => {
                const job = pending
                if (!visible || !job) return
                pending = undefined
                job.run()
            },
            Math.max(0, pending.at - Date.now())
        )
    }
    return {
        get visible() {
            return visible
        },
        show(next: boolean) {
            visible = next
            arm()
        },
        schedule(run: () => void, delay = 0) {
            pending = { run, at: Date.now() + delay }
            arm()
        },
        cancel() {
            pending = undefined
            clearTimeout(timer)
        }
    }
}

export function usePanePoll() {
    const visible = useContext(PaneVisible)
    const poll = useMemo(createPanePoll, [])
    useLayoutEffect(() => {
        poll.show(visible)
        return () => poll.show(false)
    }, [poll, visible])
    return poll
}
