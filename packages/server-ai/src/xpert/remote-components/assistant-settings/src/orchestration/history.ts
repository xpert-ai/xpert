import { useEffect, useRef } from 'react'
import { useWorkflowHistory } from '@xpert-ai/shadcn-ui/workflow-editor'
import type { Agent, CanvasGeometry, Graph } from './model'
export function useHistory(initial: Graph, geometry: CanvasGeometry) {
    return useWorkflowHistory(initial, geometry, (graph) => {
        const delegated = new Set(graph.connections.filter((c) => c.type === 'agent').map((c) => c.to))
        return {
            direction: graph.routes.length ? 'LR' : 'TB',
            nodes: [
                ...graph.nodes.map((n) => ({ ...n, height: n.protected ? geometry.rowHeight * 1.35 : undefined })),
                ...graph.workflows.map((n) => ({
                    ...n,
                    height:
                        n.config?.type === 'if-else'
                            ? geometry.rowHeight * (1 + (n.config.cases.length + 1) * 0.32)
                            : undefined
                }))
            ],
            connections: [
                ...graph.connections.filter((c) => c.type === 'agent' || !delegated.has(c.to)),
                ...graph.routes
            ]
        }
    })
}
export function useKeys(options: {
    blocked: boolean
    picked?: Agent
    undo: () => void
    redo: () => void
    duplicate: (a: Agent) => void
    copied: () => void
    remove: () => void
    escape: () => void
}) {
    const clipboard = useRef<Agent>()
    useEffect(() => {
        function key(e: KeyboardEvent) {
            if (
                e.defaultPrevented ||
                options.blocked ||
                e.isComposing ||
                document.querySelector('[role=dialog],[role=alertdialog],[role=listbox]') ||
                (e.target instanceof Element && e.target.closest('input,textarea,[contenteditable=true]'))
            )
                return
            const command = e.ctrlKey || e.metaKey
            const picked = options.picked
            const k = e.key.toLowerCase()
            if (command && k === 'z') e.shiftKey ? options.redo() : options.undo()
            else if (command && k === 'y') options.redo()
            else if (command && k === 'c' && picked && !picked.readonly) {
                clipboard.current = picked
                options.copied()
            } else if (command && k === 'v' && clipboard.current) options.duplicate(clipboard.current)
            else if (command && k === 'd' && picked && !picked.readonly) options.duplicate(picked)
            else if (k === 'delete' || k === 'backspace') options.remove()
            else if (k === 'escape') options.escape()
            else return
            e.preventDefault()
        }
        window.addEventListener('keydown', key)
        return () => window.removeEventListener('keydown', key)
    }, [options])
}
