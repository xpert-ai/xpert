import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'

export function useProjectReorder({
  id,
  disabled,
  onDrag,
  onMove
}: {
  id: string
  disabled: boolean
  onDrag: (id: string | null) => void
  onMove: (source: string, target: string, direction: 'before' | 'after') => void
}) {
  const cancel = useRef<() => void>(() => {})
  useEffect(() => () => cancel.current(), [])
  useEffect(() => {
    if (disabled) cancel.current()
  }, [disabled])
  return {
    cancel: () => cancel.current(),
    onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
      if (disabled || event.button !== 0) return
      event.preventDefault()
      cancel.current()
      const handle = event.currentTarget
      handle.focus()
      const { pointerId, clientX: x, clientY: y } = event
      let moving = false
      let finished = false
      handle.setPointerCapture(pointerId)
      const rowAt = (point: PointerEvent) =>
        document.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>('[data-project-directory-row]')
      const cleanup = () => {
        finished = true
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', stop)
        window.removeEventListener('pointercancel', abort)
        window.removeEventListener('blur', abort)
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
        onDrag(null)
      }
      const abort = () => {
        if (!finished) cleanup()
      }
      const stop = (point: PointerEvent) => {
        if (finished || point.pointerId !== pointerId) return
        // Resolve the final pointer position even when the OS coalesces intermediate movement.
        const moved = Math.hypot(point.clientX - x, point.clientY - y) >= 4
        const row = moved ? rowAt(point) : null
        const target = row?.dataset.projectDirectoryRow
        const bounds = row?.getBoundingClientRect()
        cleanup()
        if (target && bounds) onMove(id, target, point.clientY > bounds.top + bounds.height / 2 ? 'after' : 'before')
      }
      const move = (point: PointerEvent) => {
        if (finished || point.pointerId !== pointerId) return
        if (!moving) {
          if (Math.hypot(point.clientX - x, point.clientY - y) < 4) return
          moving = true
          onDrag(id)
        }
        const list = rowAt(point)?.closest<HTMLElement>('[data-sidebar-scroll="projects"]')
        if (list) {
          const bounds = list.getBoundingClientRect()
          if (point.clientY < bounds.top + 24) list.scrollTop -= 16
          if (point.clientY > bounds.bottom - 24) list.scrollTop += 16
        }
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', stop)
      window.addEventListener('pointercancel', abort)
      window.addEventListener('blur', abort)
      cancel.current = abort
    }
  }
}
