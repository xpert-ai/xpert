import { Component, createRef, type ReactNode, type RefObject } from 'react'
import type { Node } from './bridge'

type Props = {
    projectId: string
    presentationKey: string
    enabled: boolean
    tasks: Node[]
    board: RefObject<HTMLDivElement>
    children: ReactNode
}
type CardSnapshot = { rect: DOMRect; copy: HTMLElement; moving: boolean }
type Snapshot = {
    cards: Map<string, CardSnapshot>
    focus?: { id: string; label: string | null; index: number }
}
type Flight = { element: HTMLElement; copy: HTMLElement; destination: DOMRect; opacity: string; moving: boolean }

const controls = 'button, a[href], input, select, textarea, [tabindex]'
const timing = { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' } as const
const sameRect = (a: DOMRect, b: DOMRect) =>
    Math.abs(a.x - b.x) < 1 &&
    Math.abs(a.y - b.y) < 1 &&
    Math.abs(a.width - b.width) < 1 &&
    Math.abs(a.height - b.height) < 1

function cards(board: HTMLElement) {
    return new Map(
        [...board.querySelectorAll<HTMLElement>('article[data-task-id]')].map((element) => [
            element.dataset.taskId!,
            element
        ])
    )
}

// A floating copy must not reveal content that was clipped by a lane or its sticky header.
function fullyVisible(element: HTMLElement, rect: DOMRect, board: DOMRect) {
    const lane = element.closest('section')
    if (!lane || !rect.width || !rect.height) return false
    const bounds = lane.getBoundingClientRect()
    const header = lane.querySelector('header')?.getBoundingClientRect()
    return (
        rect.left >= Math.max(board.left, bounds.left) - 1 &&
        rect.right <= Math.min(board.right, bounds.right) + 1 &&
        rect.top >= Math.max(board.top, bounds.top, header?.bottom ?? bounds.top) - 1 &&
        rect.bottom <= Math.min(board.bottom, bounds.bottom) + 1
    )
}

function copyCard(element: HTMLElement) {
    const copy = element.cloneNode(true)
    if (!(copy instanceof HTMLElement)) return
    for (const node of [copy, ...copy.querySelectorAll('[id], [data-task-id]')]) {
        node.removeAttribute('id')
        node.removeAttribute('data-task-id')
    }
    copy.setAttribute('aria-hidden', 'true')
    copy.removeAttribute('data-board-motion-id')
    copy.removeAttribute('data-board-reflow-id')
    copy.inert = true
    return copy
}

/** Snapshots must precede React's cross-parent removal; a layout effect is already too late. */
export class BoardMotion extends Component<Props, object, Snapshot | null> {
    private layer = createRef<HTMLDivElement>()
    private flights = new Map<string, Flight>()
    private animations = new Set<Animation>()
    private reducedMotion?: MediaQueryList
    private resize?: ResizeObserver

    componentDidMount() {
        const board = this.props.board.current
        if (!board) return
        this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
        this.reducedMotion.addEventListener('change', this.stop)
        board.addEventListener('scroll', this.stop, true)
        board.addEventListener('pointerdown', this.stop, true)
        board.ownerDocument.addEventListener('visibilitychange', this.stop)
        window.addEventListener('resize', this.stop)
        this.resize = new ResizeObserver(this.checkDestinations)
        this.resize.observe(board)
    }

    componentWillUnmount() {
        this.stop()
        const board = this.props.board.current
        board?.removeEventListener('scroll', this.stop, true)
        board?.removeEventListener('pointerdown', this.stop, true)
        board?.ownerDocument.removeEventListener('visibilitychange', this.stop)
        window.removeEventListener('resize', this.stop)
        this.reducedMotion?.removeEventListener('change', this.stop)
        this.resize?.disconnect()
    }

    private compatible(previous: Props) {
        return (
            previous.enabled &&
            this.props.enabled &&
            previous.projectId === this.props.projectId &&
            previous.presentationKey === this.props.presentationKey &&
            this.props.board.current?.dataset.panning !== 'true' &&
            !document.hidden &&
            !this.reducedMotion?.matches
        )
    }

    getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
        const board = this.props.board.current
        if (!board || !this.compatible(previous) || typeof board.animate !== 'function') return null
        const oldStatuses = new Map(previous.tasks.map((task) => [task.id, task.status]))
        const moving = new Set(
            this.props.tasks
                .filter((task) => oldStatuses.has(task.id) && oldStatuses.get(task.id) !== task.status)
                .map((task) => task.id)
        )
        if (!moving.size) return null
        const snapshot: Snapshot = { cards: new Map() }
        const viewport = board.getBoundingClientRect()
        for (const [id, element] of cards(board)) {
            const flight = this.flights.get(id)
            const flying = flight?.copy
            const rect = (flying ?? element).getBoundingClientRect()
            if (!flying && !fullyVisible(element, rect, viewport)) continue
            const copy = copyCard(flying ?? element)
            if (!copy) continue
            snapshot.cards.set(id, { rect, copy, moving: moving.has(id) || !!flight?.moving })
            const active = board.ownerDocument.activeElement
            if (moving.has(id) && active && element.contains(active)) {
                snapshot.focus = {
                    id,
                    label: active.getAttribute('aria-label'),
                    index: [...element.querySelectorAll(controls)].indexOf(active)
                }
            }
        }
        return snapshot
    }

    componentDidUpdate(previous: Props, _state: object, snapshot: Snapshot | null) {
        if (!this.compatible(previous)) this.stop()
        else if (snapshot) this.play(snapshot)
        else this.checkDestinations()
    }

    private checkDestinations = () => {
        for (const flight of this.flights.values()) {
            if (!flight.element.isConnected || !sameRect(flight.destination, flight.element.getBoundingClientRect())) {
                this.stop()
                break
            }
        }
    }

    private animate(element: HTMLElement, frames: Keyframe[], finish?: () => void) {
        const animation = element.animate(frames, timing)
        this.animations.add(animation)
        const clean = () => {
            animation.onfinish = animation.oncancel = null
            this.animations.delete(animation)
            finish?.()
            animation.cancel()
        }
        animation.onfinish = animation.oncancel = clean
    }

    private finishFlight(id: string) {
        const flight = this.flights.get(id)
        if (!flight) return
        flight.element.style.opacity = flight.opacity
        flight.copy.remove()
        this.resize?.unobserve(flight.element)
        this.flights.delete(id)
    }

    private stop = () => {
        for (const animation of this.animations) {
            animation.onfinish = animation.oncancel = null
            animation.cancel()
        }
        this.animations.clear()
        for (const id of this.flights.keys()) this.finishFlight(id)
    }

    private play(snapshot: Snapshot) {
        this.stop()
        const board = this.props.board.current
        const layer = this.layer.current
        if (!board || !layer) return
        const viewport = board.getBoundingClientRect()
        const origin = layer.getBoundingClientRect()
        const elements = cards(board)
        // Finish all geometry reads before hiding targets or starting transform animations.
        const destinations = new Map(
            [...elements].map(([id, element]) => {
                const rect = element.getBoundingClientRect()
                return [id, { rect, visible: fullyVisible(element, rect, viewport) }]
            })
        )
        try {
            for (const [id, before] of snapshot.cards) {
                const element = elements.get(id)
                const destination = destinations.get(id)
                if (!element || !destination?.visible) continue
                const after = destination.rect
                if (before.moving || !sameRect(before.rect, after)) {
                    const copy = before.copy
                    if (before.moving) copy.dataset.boardMotionId = id
                    else copy.dataset.boardReflowId = id
                    Object.assign(copy.style, {
                        position: 'absolute',
                        margin: '0',
                        left: `${before.rect.left - origin.left}px`,
                        top: `${before.rect.top - origin.top}px`,
                        width: `${before.rect.width}px`,
                        height: `${before.rect.height}px`,
                        transformOrigin: 'top left',
                        transform: 'none',
                        opacity: '1',
                        pointerEvents: 'none',
                        zIndex: before.moving ? '1' : '0',
                        transition: 'none'
                    })
                    this.flights.set(id, {
                        element,
                        copy,
                        destination: after,
                        opacity: element.style.opacity,
                        moving: before.moving
                    })
                    layer.append(copy)
                    element.style.opacity = '0'
                    this.resize?.observe(element)
                    this.animate(
                        copy,
                        [
                            { transform: 'translate(0px, 0px) scale(1, 1)' },
                            {
                                transform: `translate(${after.left - before.rect.left}px, ${after.top - before.rect.top}px) scale(${after.width / before.rect.width}, ${after.height / before.rect.height})`
                            }
                        ],
                        () => this.finishFlight(id)
                    )
                }
            }
        } catch {
            // An unavailable animation must never leave an authoritative task hidden.
            this.stop()
        }
        const focus = snapshot.focus
        if (focus && board.ownerDocument.activeElement === board.ownerDocument.body) {
            const candidates = [...(elements.get(focus.id)?.querySelectorAll<HTMLElement>(controls) ?? [])]
            const control = focus.label
                ? candidates.find((candidate) => candidate.getAttribute('aria-label') === focus.label)
                : candidates[focus.index]
            control?.focus({ preventScroll: true })
        }
    }

    render() {
        return (
            <div className="relative isolate flex min-h-0 min-w-0 flex-1 overflow-hidden">
                {this.props.children}
                <div
                    ref={this.layer}
                    aria-hidden="true"
                    data-board-motion-layer=""
                    className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
                />
            </div>
        )
    }
}
