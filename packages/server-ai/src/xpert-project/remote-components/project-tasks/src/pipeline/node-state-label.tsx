import {
    Activity,
    Ban,
    Check,
    Circle,
    CircleCheck,
    CircleDashed,
    CircleDot,
    CircleHelp,
    CirclePause,
    CircleX,
    Clock3,
    History,
    Hourglass,
    ListOrdered,
    LoaderCircle,
    SkipForward,
    TriangleAlert,
    type RoundedIcon
} from '@/icons/hugeicons'
import type { PipelineNode } from './bridge'

type NodeState = PipelineNode['projection']['state']
type StateValue = NodeState[keyof NodeState]

export function primaryNodeState(state: NodeState) {
    if (state.freshness === 'superseded') return 'superseded'
    if (state.applicability !== 'selected') return state.applicability
    if (state.lifecycle !== 'pending' && state.lifecycle !== 'active') return state.lifecycle
    // Execution success alone does not complete the business node or resolve its next action.
    if (state.runtime !== 'none' && state.runtime !== 'succeeded') return state.runtime
    return state.readiness
}

const appearance = {
    completed: [CircleCheck, 'text-success'],
    succeeded: [CircleCheck, 'text-success'],
    current: [CircleCheck, 'text-success'],
    ready: [CircleDot, 'text-info'],
    selected: [Check, 'text-info'],
    active: [Activity, 'text-info'],
    running: [LoaderCircle, 'text-info'],
    queued: [ListOrdered, 'text-info'],
    waiting: [Clock3, 'text-warning'],
    blocked: [TriangleAlert, 'text-warning'],
    unknown: [CircleHelp, 'text-warning'],
    cancelling: [CirclePause, 'text-warning'],
    failed: [CircleX, 'text-destructive'],
    none: [Circle, 'text-muted-foreground'],
    pending: [CircleDashed, 'text-muted-foreground'],
    undetermined: [Hourglass, 'text-muted-foreground'],
    excluded: [SkipForward, 'text-muted-foreground'],
    cancelled: [Ban, 'text-muted-foreground'],
    superseded: [History, 'text-muted-foreground']
} satisfies Record<StateValue, [RoundedIcon, string]>

export function NodeStateLabel({ value, children }: { value: StateValue; children: string }) {
    const [Icon, color] = appearance[value]
    return (
        <span className={`inline-flex max-w-full items-baseline gap-1.5 align-baseline font-medium ${color}`}>
            <Icon aria-hidden="true" className="size-[1em] shrink-0 self-center" />
            <span>{children}</span>
        </span>
    )
}
