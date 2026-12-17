import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { TrailStep } from '@xpert-ai/contracts'
import { TurnActions, type TurnControls } from './turn-actions'

type Anchor = { id: string; target: SVGGElement }
export function useTurnPreview(
    controls: TurnControls | undefined,
    steps: TrailStep[],
    viewport: React.RefObject<HTMLDivElement>,
    panel: React.RefObject<HTMLElement>,
    panelOpen: boolean
) {
    const [anchor, setAnchor] = useState<Anchor>()
    const id = useId()
    const card = useRef<HTMLDivElement>(null)
    const timer = useRef<ReturnType<typeof setTimeout>>()
    const ignoreFocus = useRef(false)
    const step = anchor && steps.find((step) => step.id === anchor.id)
    const cancel = () => clearTimeout(timer.current)
    const close = () => {
        cancel()
        setAnchor(undefined)
    }
    const leave = () => {
        cancel()
        timer.current = setTimeout(() => {
            if (!card.current?.contains(document.activeElement)) close()
        }, 340)
    }
    useEffect(() => cancel, [])
    useEffect(() => {
        if (!anchor) return
        const dismiss = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            if (card.current?.contains(document.activeElement)) {
                ignoreFocus.current = true
                anchor.target.focus({ preventScroll: true })
                ignoreFocus.current = false
            }
            close()
        }
        document.addEventListener('keydown', dismiss, true)
        return () => document.removeEventListener('keydown', dismiss, true)
    }, [anchor])
    useLayoutEffect(() => {
        const parent = viewport.current
        const node = card.current
        if (!anchor || !node || !parent) return
        const place = () => {
            const area = parent.getBoundingClientRect()
            const mark = anchor.target.getBoundingClientRect()
            if (!anchor.target.isConnected || !mark.width || !area.width) return close()
            const right = panelOpen && panel.current ? area.width - panel.current.offsetWidth - 24 : area.width
            const width = Math.min(328, right - 16)
            if (width < 208) return close()
            node.style.width = width + 'px'
            node.style.maxHeight = Math.max(0, area.height - 16) + 'px'
            const x = mark.left - area.left + mark.width / 2
            const y = mark.top - area.top
            const top = y >= node.offsetHeight + 8 ? y - node.offsetHeight : y + mark.height
            node.style.left = Math.max(8, Math.min(x - width / 2, right - width - 8)) + 'px'
            node.style.top = Math.max(8, Math.min(top, area.height - node.offsetHeight - 8)) + 'px'
        }
        place()
        const observer = new ResizeObserver(place)
        observer.observe(node)
        observer.observe(parent)
        return () => observer.disconnect()
    }, [anchor, viewport, panel, panelOpen])
    const bindings = (item: TrailStep) => {
        if (!controls || item.kind !== 'turn') return {}
        return {
            'aria-haspopup': 'dialog' as const,
            'aria-expanded': item.id === anchor?.id,
            'aria-controls': item.id === anchor?.id ? id : undefined,
            onPointerEnter: (event: React.PointerEvent<SVGGElement>) => {
                if (event.pointerType === 'touch' || event.buttons) return
                const target = event.currentTarget
                cancel()
                if (anchor?.id !== item.id) timer.current = setTimeout(() => setAnchor({ id: item.id, target }), 150)
            },
            onPointerLeave: leave,
            onFocus: (event: React.FocusEvent<SVGGElement>) => {
                cancel()
                if (!ignoreFocus.current) setAnchor({ id: item.id, target: event.currentTarget })
            },
            onBlur: leave,
            onKeyDownCapture: (event: React.KeyboardEvent<SVGGElement>) => {
                if (event.key === 'Tab' && !event.shiftKey && anchor?.id === item.id) {
                    const first = card.current?.querySelector('button:not(:disabled)')
                    if (first instanceof HTMLButtonElement) {
                        event.preventDefault()
                        first.focus()
                    }
                }
            }
        }
    }
    const preview = controls && step && anchor && (
        <div
            id={id}
            ref={card}
            role="dialog"
            aria-label={controls.labels.turnActions}
            data-testid="turn-preview"
            className="absolute z-30 overflow-auto rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg"
            onPointerEnter={cancel}
            onPointerLeave={leave}
            onFocusCapture={cancel}
            onBlurCapture={leave}
        >
            <TurnActions key={step.id} step={step} controls={controls} />
        </div>
    )
    return { bindings, preview, close }
}
