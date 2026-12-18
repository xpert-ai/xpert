import {
    Activity,
    AlertCircle,
    CheckCircle2,
    CircleHelp,
    CirclePause,
    CircleX,
    ListTodo,
    Clock,
    GitBranch,
    MessageSquare,
    Server,
    Terminal,
    Workflow
} from '@/icons/hugeicons'
import { Avatar, AvatarFallback, AvatarImage, Badge, Skeleton } from '@xpert-ai/shadcn-ui'
import type { ActivityNode, Portrait } from './model'
import { status, type Labels } from './labels'

const kinds = {
    thread: MessageSquare,
    task: ListTodo,
    invocation: Terminal,
    service: Server,
    pipeline: Workflow,
    node: GitBranch
}
export function AssistantPortrait({ avatar, name }: { avatar?: Portrait; name: string }) {
    const codes = avatar?.emoji?.unified?.split('-').map((value) => Number.parseInt(value, 16))
    const emoji =
        codes?.length && codes.length <= 32 && codes.every((code) => code >= 0 && code <= 0x10ffff)
            ? String.fromCodePoint(...codes)
            : undefined
    return (
        <Avatar aria-hidden size="sm" className="overflow-hidden rounded-lg after:rounded-lg">
            {avatar?.url && (
                <AvatarImage src={avatar.url} alt="" referrerPolicy="no-referrer" className="rounded-none" />
            )}
            <AvatarFallback
                className="rounded-none bg-background text-xs font-medium"
                style={{ backgroundColor: avatar?.background ?? undefined }}
            >
                {emoji || Array.from(name.trim())[0]}
            </AvatarFallback>
        </Avatar>
    )
}
export function KindIcon({ kind, label }: { kind: ActivityNode['kind']; label: string }) {
    const Icon = kinds[kind]
    return (
        <Badge variant="secondary" title={label} className="size-7 rounded-lg bg-muted p-0 text-muted-foreground">
            <span className="sr-only">{label}</span>
            <span className={kind === 'task' ? 'text-info' : undefined}>
                <Icon aria-hidden className="size-[18px]" />
            </span>
        </Badge>
    )
}

function appearance(n: ActivityNode) {
    if (['failed', 'error', 'timeout'].includes(n.status))
        return [CircleX, 'text-destructive', 'bg-destructive/10'] as const
    if (['unknown', 'unverified', 'suspected_stale', 'lost'].includes(n.status))
        return [CircleHelp, 'text-muted-foreground', 'bg-muted'] as const
    if (n.attention || n.slow || n.diagnostics || ['blocked', 'interrupted', 'awaiting_new_subject'].includes(n.status))
        return [AlertCircle, 'text-warning', 'bg-warning/10'] as const
    if (['completed', 'succeeded', 'success'].includes(n.status))
        return [CheckCircle2, 'text-success', 'bg-success/10'] as const
    if (['active', 'busy', 'running', 'starting'].includes(n.status))
        return [Activity, 'text-info', 'bg-info/10'] as const
    if (['paused', 'pausing'].includes(n.status)) return [CirclePause, 'text-muted-foreground', 'bg-muted'] as const
    return [Clock, 'text-muted-foreground', 'bg-muted'] as const
}
export function Indicator({ n }: { n: ActivityNode }) {
    const [Icon, tone] = appearance(n)
    return <Icon aria-hidden="true" className={'size-4 shrink-0 ' + tone} />
}
export function StateBadge({ n, t }: { n: ActivityNode; t: Labels }) {
    const [, , surface] = appearance(n)
    return (
        <Badge
            variant="secondary"
            className={'h-auto max-w-full min-w-0 shrink gap-1.5 px-2 py-1 text-foreground ' + surface}
        >
            <Indicator n={n} />
            <span className="truncate" title={status(n, t)}>
                {status(n, t)}
            </span>
        </Badge>
    )
}
export function LoadingRows({ label }: { label: string }) {
    return (
        <div role="status" className="space-y-3 px-5 py-3 sm:px-7">
            <span className="sr-only">{label}</span>
            {[0, 1, 2, 3].map((i) => (
                <div key={i} aria-hidden="true" className="flex items-center gap-3 py-2">
                    <Skeleton className="size-7 rounded-lg" />
                    <div className="flex-1 space-y-2">
                        <Skeleton className={'h-3 rounded ' + (i % 2 ? 'w-1/3' : 'w-1/2')} />
                        <Skeleton className="h-2 w-1/4 rounded" />
                    </div>
                    <Skeleton className="h-5 w-16 rounded-full" />
                </div>
            ))}
        </div>
    )
}
