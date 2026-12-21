import { useEffect, useState } from 'react'

// The host polls every five seconds. Never extrapolate past three missed polls.
const staleAfter = 15_000

export function useTimelineClock(active: boolean, visible: boolean, updatedAt: string | null, failed: boolean) {
    const [tick, setTick] = useState(() => Date.now())
    const [online, setOnline] = useState(() => navigator.onLine !== false)
    const [resumeAfter, setResumeAfter] = useState(0)
    const sync = updatedAt ? Date.parse(updatedAt) : 0
    const fresh = online && !failed && visible && sync > resumeAfter && tick - sync < staleAfter
    useEffect(() => {
        const offline = () => setOnline(false)
        const reconnect = () => {
            setResumeAfter(Date.now())
            setOnline(true)
        }
        window.addEventListener('offline', offline)
        window.addEventListener('online', reconnect)
        return () => {
            window.removeEventListener('offline', offline)
            window.removeEventListener('online', reconnect)
        }
    }, [])
    useEffect(() => {
        if (!visible) setResumeAfter(Date.now())
        if (!active || !fresh) return
        setTick(Date.now())
        const timer = window.setInterval(() => setTick(Date.now()), 1000)
        return () => window.clearInterval(timer)
    }, [active, fresh, visible])
    return { now: active ? tick : sync || tick, fresh }
}
