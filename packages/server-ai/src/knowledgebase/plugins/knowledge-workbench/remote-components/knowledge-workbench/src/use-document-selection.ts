import { useEffect, useRef, useState } from 'react'
import { notify, syncAssistantContext } from './bridge'
import { t } from './i18n'
import type { DocumentRow } from './types'

type Selection = Record<string, DocumentRow>

// A preview is independent of the documents included in chat. Show the checkmark only after host acknowledgement.
export function useDocumentSelection(knowledgebaseId?: string) {
    const [confirmed, setConfirmed] = useState<{ id: string; rows: Selection } | null>(null)
    const current = useRef<{ id: string; rows: Selection } | null>(null)
    const selected = confirmed?.id === knowledgebaseId ? (confirmed?.rows ?? {}) : {}

    useEffect(() => {
        setConfirmed(null)
        if (knowledgebaseId) {
            const initial = { id: knowledgebaseId, rows: {} }
            current.current = initial
            void syncAssistantContext(knowledgebaseId, []).catch(() => {
                if (current.current === initial) notify(t('selectionFailed'), 'error')
            })
        }
        return () => {
            current.current = null
        }
    }, [knowledgebaseId])

    async function toggleDocument(row: DocumentRow) {
        if (!knowledgebaseId || row.isFolder || (row.knowledgebaseId && row.knowledgebaseId !== knowledgebaseId)) return
        const rows = { ...current.current?.rows }
        if (rows[row.id]) delete rows[row.id]
        else rows[row.id] = row
        const request = { id: knowledgebaseId, rows }
        current.current = request
        try {
            await syncAssistantContext(knowledgebaseId, Object.values(rows))
            if (current.current === request) setConfirmed(request)
        } catch {
            if (current.current !== request) return
            current.current = { id: knowledgebaseId, rows: selected }
            notify(t('selectionFailed'), 'error')
        }
    }

    return { selected, toggleDocument }
}
