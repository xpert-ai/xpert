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
    type LucideIcon
} from 'lucide-react'
import type { PipelineNode } from './bridge'

type NodeState = PipelineNode['projection']['state']
type StateValue = NodeState[keyof NodeState]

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
} satisfies Record<StateValue, [LucideIcon, string]>

export function NodeStateLabel({ value, children }: { value: StateValue; children: string }) {
    const [Icon, color] = appearance[value]
    return (
        <span className={`inline-flex max-w-full items-baseline gap-1.5 align-baseline font-medium ${color}`}>
            <Icon aria-hidden="true" className="size-[1em] shrink-0 self-center" />
            <span>{children}</span>
        </span>
    )
}
