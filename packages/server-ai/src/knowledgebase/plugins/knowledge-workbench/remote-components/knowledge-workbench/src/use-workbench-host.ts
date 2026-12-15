import { useEffect, useRef, useState } from 'react'
import { connectHost } from './bridge'
import { extractCitationTarget, extractInitialCitationTarget, type KnowledgeWorkbenchCitationTarget } from './utils'

type WorkbenchHostState = {
    knowledgebaseId: string
    target: KnowledgeWorkbenchCitationTarget | null
    canSelectForChat: boolean
}

type HostHandlers = {
    openCitation: (target: KnowledgeWorkbenchCitationTarget) => void
    resetContext: () => void
}

// Keep one listener per mounted scope. Re-sending ready on each search or preview can replay the initial citation.
export function useWorkbenchHost(handlers: HostHandlers) {
    const [host, setHost] = useState<WorkbenchHostState | null>(null)
    const latest = useRef(handlers)
    useEffect(() => {
        latest.current = handlers
    })
    useEffect(
        () =>
            connectHost(
                (canSelectForChat, query) => {
                    const target = extractInitialCitationTarget(query)
                    const id = target?.knowledgebaseId ?? query?.parameters?.knowledgebaseId
                    setHost({ knowledgebaseId: typeof id === 'string' ? id : '', target, canSelectForChat })
                },
                (event) => {
                    const target = extractCitationTarget(event)
                    if (target.documentId) latest.current.openCitation(target)
                },
                () => latest.current.resetContext()
            ),
        []
    )
    return host
}
