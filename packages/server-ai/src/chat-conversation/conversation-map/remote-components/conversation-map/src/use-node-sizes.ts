import { useCallback, useState } from 'react'
import type { Node, NodeChange } from '@xyflow/react'
import type { NodeSize } from './layout'

// React Flow drops handle positions when a controlled node loses its measurements.
// Keep them across data updates so edges and their animations stay mounted.
export function useNodeSizes<NodeType extends Node>() {
    const [sizes, setSizes] = useState<ReadonlyMap<string, NodeSize>>(() => new Map())
    const onNodesChange = useCallback((changes: NodeChange<NodeType>[]) => {
        setSizes((previous) => {
            const next = new Map(previous)
            let changed = false
            for (const change of changes) {
                if (change.type !== 'dimensions' || !change.dimensions) continue
                const { width, height } = change.dimensions
                const before = previous.get(change.id)
                if (width > 0 && height > 0 && (before?.width !== width || before?.height !== height)) {
                    next.set(change.id, { width, height })
                    changed = true
                }
            }
            return changed ? next : previous
        })
    }, [])
    return { sizes, onNodesChange }
}
