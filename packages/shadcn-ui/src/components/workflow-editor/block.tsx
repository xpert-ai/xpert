import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react'
import { useLayoutEffect, type ReactNode } from 'react'
import { Lock } from '../../icons/hugeicons'
export type WorkflowPort = { id: string; label?: string; locked?: boolean }
export type WorkflowBlockNode = Node<
  {
    title: string
    label: string
    icon: ReactNode
    outputs: WorkflowPort[]
    detail?: string
    lockLabel?: string
  },
  'workflow'
>
export function WorkflowBlock({ id, selected, data, isConnectable }: NodeProps<WorkflowBlockNode>) {
  const update = useUpdateNodeInternals()
  const ports = JSON.stringify(data.outputs)
  useLayoutEffect(() => {
    update(id)
  }, [update, id, ports])
  return (
    <div
      className={
        'relative rounded-xl border bg-card text-card-foreground shadow-sm ' +
        (selected ? 'border-info ring-2 ring-info/20' : 'border-border')
      }
    >
      <div className="flex items-center gap-2 p-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-foreground">{data.icon}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs text-muted-foreground">{data.label}</div>
          <div className="truncate font-semibold" title={data.title}>
            {data.title}
          </div>
        </div>
        {data.lockLabel && <Lock className="size-4 text-muted-foreground" aria-label={data.lockLabel} />}
      </div>
      {data.detail && <div className="truncate px-3 pb-2 text-xs text-muted-foreground">{data.detail}</div>}
      <Handle type="target" id="edge-in" position={Position.Left} isConnectable={isConnectable} />
      {data.outputs.map((port) =>
        port.label ? (
          <div key={port.id} className="relative border-t px-3 py-1.5 text-right text-xs text-muted-foreground">
            {port.label}
            <Handle
              type="source"
              id={port.id}
              position={Position.Right}
              isConnectable={isConnectable && !port.locked}
            />
          </div>
        ) : (
          <Handle
            key={port.id}
            type="source"
            id={port.id}
            position={Position.Right}
            isConnectable={isConnectable && !port.locked}
          />
        )
      )}
    </div>
  )
}
