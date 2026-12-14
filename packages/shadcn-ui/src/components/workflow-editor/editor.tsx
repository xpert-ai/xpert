import { useState, type Dispatch, type SetStateAction } from 'react'
import { ReactFlow, Background, MiniMap, type Node, type ReactFlowProps, type XYPosition as Point } from '@xyflow/react'

export type WorkflowEditorProps<N extends Node> = Omit<
  ReactFlowProps<N>,
  'onNodesChange' | 'nodes' | 'onSelectionChange'
> & {
  nodes: N[]
  rem?: number
  minimap?: boolean
  onSelectionChange: Dispatch<SetStateAction<string[]>>
  onPositions: (points: Map<string, Point>) => void
}
// Keep transient measurements and pointer moves here. Only final coordinates enter the consumer's history.
export function WorkflowEditor<N extends Node>({
  nodes,
  rem = 16,
  minimap = true,
  onSelectionChange,
  onPositions,
  children,
  ...props
}: WorkflowEditorProps<N>) {
  const [sizes, measure] = useState(new Map<string, { width: number; height: number }>())
  const [drag, move] = useState(new Map<string, Point>())
  return (
    <div data-workflow-editor="" className="absolute inset-0">
      <ReactFlow<N>
        nodes={nodes.map((n) => ({ ...n, position: drag.get(n.id) ?? n.position, measured: sizes.get(n.id) }))}
        zoomOnDoubleClick={false}
        selectionKeyCode="Shift"
        multiSelectionKeyCode={['Meta', 'Control']}
        fitViewOptions={{ padding: 0.22, maxZoom: 1.15 }}
        minZoom={0.1}
        maxZoom={2}
        deleteKeyCode={null}
        {...props}
        onNodesChange={(changes) => {
          const dimensions = changes.filter((c) => c.type === 'dimensions')
          if (dimensions.length)
            measure((prev) => {
              const next = new Map(prev)
              let changed = false
              for (const c of dimensions) {
                const d = c.dimensions,
                  old = prev.get(c.id)
                if (d && d.width > 0 && d.height > 0 && (old?.width !== d.width || old?.height !== d.height)) {
                  next.set(c.id, d)
                  changed = true
                }
              }
              return changed ? next : prev
            })
          const choices = changes.filter((c) => c.type === 'select')
          if (choices.length)
            onSelectionChange((old) => {
              const ids = new Set(old)
              for (const c of choices) c.selected ? ids.add(c.id) : ids.delete(c.id)
              return [...ids]
            })
          const positions = changes.filter((c) => c.type === 'position')
          if (positions.length) {
            const end = new Map<string, Point>()
            move((prev) => {
              const next = new Map(prev)
              for (const c of positions)
                if (c.position && c.dragging) next.set(c.id, c.position)
                else next.delete(c.id)
              return next
            })
            for (const c of positions) if (c.position && !c.dragging) end.set(c.id, c.position)
            if (end.size) onPositions(end)
          }
        }}
      >
        <Background gap={1.25 * rem} size={rem / 12} />
        {minimap && (
          <MiniMap
            pannable
            zoomable
            position="bottom-left"
            className="hidden overflow-hidden rounded-xl border shadow-sm md:block"
            style={{
              width: rem * 8.75,
              height: rem * 5.75,
              margin: '1rem',
              bottom: 'calc(var(--canvas-bar, 0rem) + 1.25rem)'
            }}
            nodeColor="var(--muted-foreground)"
            maskColor="color-mix(in srgb, var(--muted) 65%, transparent)"
          />
        )}
        {children}
      </ReactFlow>
    </div>
  )
}
