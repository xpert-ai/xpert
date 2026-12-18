import { useEffect, useState } from 'react'
import type { MapNode } from '../../../schema'
import { runningResultSchema } from '../../../trail.schema'
import { readItem } from './use-trail'
import { usePanePoll } from './pane-poll'

export function useRunningThreads(enabled: boolean, items: MapNode[], projectId: string | null | undefined) {
    const poll = usePanePoll()
    const [running, set] = useState<{ conversationId: string; threadId: string }[]>([])
    const ids = enabled
        ? items
              .flatMap((n) => (n.kind === 'conversation' && n.conversationId ? [n.conversationId] : []))
              .slice(0, 50)
              .join(',')
        : ''
    useEffect(() => {
        set([])
        if (!ids || projectId === undefined) return
        let active = true
        const load = async () => {
            try {
                const rows = await readItem(runningResultSchema, {
                    operation: 'runningThreads',
                    conversationIds: ids.split(','),
                    projectId
                })
                if (active) set(rows)
            } catch {
                if (active) set([])
            } finally {
                if (active) poll.schedule(load, 5000)
            }
        }
        poll.schedule(load)
        return () => {
            active = false
            poll.cancel()
        }
    }, [ids, projectId, poll])
    return running
}
