import { useState, type ReactNode } from 'react'
import { useReactFlow } from '@xyflow/react'
import type { XYPosition as Point } from '@xyflow/react'
import { Card } from '../ui/card'
export function WorkflowPanel({
  children,
  title,
  anchor,
  nodeWidth
}: {
  children: ReactNode
  title: string
  anchor?: Point
  nodeWidth: number
}) {
  const flow = useReactFlow()
  // Choose a side once when the inspector opens so it stays still during pan and zoom.
  const [left] = useState(
    () => anchor && flow.flowToScreenPosition({ x: anchor.x + nodeWidth / 2, y: anchor.y }).x > window.innerWidth / 2
  )
  return (
    <Card
      size="sm"
      role="region"
      aria-label={title}
      className={
        'absolute bottom-[var(--canvas-offset,1rem)] z-20 max-h-[min(55%,calc(100%-2*var(--canvas-offset,1rem)-2rem))] gap-0 overflow-x-hidden overflow-y-auto [scrollbar-width:thin] [&>*]:shrink-0 overscroll-contain rounded-2xl py-0 shadow-lg max-sm:inset-x-3 max-sm:mx-auto max-sm:max-w-sm sm:top-[var(--canvas-offset,1rem)] sm:bottom-auto sm:max-h-[calc(100%-2*var(--canvas-offset,1rem))] sm:w-80 ' +
        (left ? 'sm:left-4' : 'sm:right-4')
      }
    >
      {children}
    </Card>
  )
}
