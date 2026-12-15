import { useState } from 'react'
import { Bot } from '@/icons/hugeicons'
import { cn } from '@xpert-ai/shadcn-ui'
import type { Node } from './bridge'
import { type Attempt, owner } from './model'
import { type Texts } from './i18n'
import { ExecutionIndicators } from './execution-indicators'

export function avatarEmoji(unified: string | undefined) {
    if (!unified || !/^[\da-f]+(?:-[\da-f]+)*$/i.test(unified)) return null
    const points = unified.split('-').map((part) => parseInt(part, 16))
    return points.every((point) => point <= 0x10ffff) ? String.fromCodePoint(...points) : null
}

export function AssigneeAvatar({ avatar, className }: { avatar: Node['assigneeAvatar']; className?: string }) {
    const [failedUrl, setFailedUrl] = useState<string | null>(null)
    const emoji = avatarEmoji(avatar?.emoji?.unified)
    return (
        <span
            aria-hidden
            data-slot="assignee-avatar"
            className={cn(
                'flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-sm',
                className
            )}
            style={{ backgroundColor: avatar?.background }}
        >
            {avatar?.url && failedUrl !== avatar.url ? (
                <img
                    src={avatar.url}
                    alt=""
                    className="size-full object-cover"
                    onError={() => setFailedUrl(avatar.url ?? null)}
                />
            ) : emoji ? (
                <span className="size-[1em] shrink-0 leading-none">{emoji}</span>
            ) : (
                <Bot className="size-3.5" />
            )}
        </span>
    )
}

/** Names, avatars and attempts all come from the generic project graph. */
export function Assignee({
    task,
    attempts,
    t,
    locale,
    onError,
    showExecutions = true,
    className,
    taskTitles,
    laneHeading,
    laneSelected,
    onLane
}: {
    task: Node
    attempts: Attempt[]
    t: Texts
    locale: string
    onError: (message: string) => void
    showExecutions?: boolean
    className?: string
    taskTitles?: ReadonlyMap<string, string>
    laneHeading?: string
    laneSelected?: boolean
    onLane?: () => void
}) {
    const name = owner(task, t.unassigned, t.unnamedAssistant)
    return (
        <div
            className={cn(
                'flex min-w-0 items-center gap-1.5 overflow-hidden px-3 text-xs text-muted-foreground',
                laneHeading && 'flex-wrap gap-2 px-0',
                className
            )}
        >
            {task.assigneeXpertId && (
                <AssigneeAvatar
                    avatar={task.assigneeAvatar}
                    className={laneHeading ? 'size-8 rounded-lg border text-lg shadow-sm' : undefined}
                />
            )}
            {laneHeading ? (
                <div className="min-w-0 flex-1">
                    <button
                        onClick={onLane}
                        aria-pressed={laneSelected}
                        className="mb-1 flex max-w-full items-center gap-1.5 rounded-sm text-left text-sm font-semibold text-foreground focus-visible:outline-ring"
                    >
                        <span className="truncate text-sm font-semibold" title={laneHeading}>
                            {laneHeading}
                        </span>
                        <Bot className="size-3.5 shrink-0" />
                    </button>
                    <button
                        onClick={onLane}
                        className="line-clamp-2 w-full break-words rounded-sm text-left text-xs underline decoration-muted-foreground/50 underline-offset-4 focus-visible:outline-ring"
                        title={name}
                    >
                        <span className="text-xs">{name}</span>
                    </button>
                </div>
            ) : (
                <span className="min-w-8 truncate" title={name}>
                    {name}
                </span>
            )}
            {showExecutions && (
                <ExecutionIndicators
                    title={task.title}
                    attempts={attempts}
                    t={t}
                    locale={locale}
                    onError={onError}
                    taskTitles={taskTitles}
                    className={laneHeading ? 'basis-full justify-end' : 'max-w-[50%] shrink-0'}
                />
            )}
        </div>
    )
}
