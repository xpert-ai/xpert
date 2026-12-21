import { taskPermissions } from './permissions'
import { useEffect, useState, type MutableRefObject } from 'react'
import { z } from 'zod'
import { Bot, GitBranch, ChevronRight } from '@/icons/hugeicons'
import {
    Button,
    Badge,
    Input,
    Label,
    Tabs,
    TabsList,
    TabsTrigger,
    TabsContent,
    DropdownMenu,
    DropdownMenuTrigger,
    DropdownMenuContent,
    DropdownMenuCheckboxItem,
    buttonVariants
} from '@xpert-ai/shadcn-ui'
import { forecastProjectTasks } from '@xpert-ai/contracts'
import { graphSchema, request, type Graph, type Node } from './bridge'
import { type Texts, dateTime } from './i18n'
import { owner } from './model'
import { Status, Choice, Empty } from './ui'
import { TaskTypeIcon } from './task-type-icon'
import { TaskExecutionHistory } from './task-execution-history'

function toLocal(value: string | null) {
    if (!value) return ''
    const date = new Date(value)
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
/** The view owns the draft while the detail Dialog is open. */
export interface DetailDraft {
    taskId: string
    tab: string
    dirty: boolean
    revision: number
    start: string
    minutes: string
    parent: string
    dependencies: string[]
}
export function TaskDetail({
    graph,
    task,
    t,
    locale,
    select,
    onGraph,
    onDirty,
    draftRef
}: {
    graph: Graph
    task: Node
    t: Texts
    locale: string
    select: (task: Node) => void
    onGraph: (graph: Graph) => void
    onDirty: (dirty: boolean) => void
    draftRef: MutableRefObject<DetailDraft | null>
}) {
    const cached = draftRef.current?.taskId === task.id ? draftRef.current : null
    const attempts = graph.executions.filter((item) => item.taskId === task.id).sort((a, b) => b.attempt - a.attempt)
    const [tab, setTab] = useState(cached?.tab ?? ((task.executionCount ?? attempts.length) ? 'history' : 'overview'))
    const [busy, setBusy] = useState<string | null>(null),
        [error, setError] = useState<string | null>(null)
    const [saved, setSaved] = useState(false),
        [dirty, setDirty] = useState(cached?.dirty ?? false)
    const [revision, setRevision] = useState(cached?.revision ?? task.revision),
        [start, setStart] = useState(cached?.start ?? toLocal(task.plannedStartAt))
    const duration =
        task.estimatedDurationMs ??
        (task.plannedStartAt && task.plannedEndAt
            ? Date.parse(task.plannedEndAt) - Date.parse(task.plannedStartAt)
            : null)
    const [minutes, setMinutes] = useState(cached?.minutes ?? (duration == null ? '' : String(duration / 60000)))
    const [parent, setParent] = useState(cached?.parent ?? task.parentTaskId ?? 'none'),
        [dependencies, setDependencies] = useState(cached?.dependencies ?? task.predecessorIds)
    const [impact, setImpact] = useState<Array<{ id: string; end: string | null }> | null>(null)
    const permissions = taskPermissions(graph)
    const canEdit = permissions.can('task.update')
    useEffect(() => {
        onDirty(dirty)
    }, [dirty, onDirty])
    useEffect(() => {
        draftRef.current = { taskId: task.id, tab, dirty, revision, start, minutes, parent, dependencies }
    }, [draftRef, task.id, tab, dirty, revision, start, minutes, parent, dependencies])
    const edit = () => {
        setDirty(true)
        setSaved(false)
        setImpact(null)
    }
    const reload = () => {
        setRevision(task.revision)
        setStart(toLocal(task.plannedStartAt))
        setMinutes(duration == null ? '' : String(duration / 60000))
        setParent(task.parentTaskId ?? 'none')
        setDependencies(task.predecessorIds)
        setDirty(false)
        setImpact(null)
        setError(null)
    }
    const patch = () => {
        if (revision !== task.revision) throw Error(t.conflict)
        const ms = minutes.trim() === '' ? null : Number(minutes) * 60000
        if ((ms != null && (!Number.isFinite(ms) || ms < 0)) || (start && !Number.isFinite(Date.parse(start))))
            throw Error(t.invalid)
        return {
            taskId: task.id,
            expectedRevision: revision,
            plannedStartAt: start ? new Date(start).toISOString() : null,
            plannedEndAt: start && ms != null ? new Date(Date.parse(start) + ms).toISOString() : null,
            estimatedDurationMs: ms,
            ...(!task.providerKey
                ? { parentTaskId: parent === 'none' ? null : parent, predecessorIds: dependencies }
                : {})
        }
    }
    const act = async (key: string, operation: () => Promise<void> | void) => {
        setBusy(key)
        setError(null)
        try {
            await operation()
        } catch (error) {
            setError(error instanceof Error ? error.message : t.error)
        } finally {
            setBusy(null)
        }
    }
    return (
        <div className="flex min-h-0 flex-col gap-4">
            <div className="space-y-2">
                <h2 className="flex items-start gap-2 text-lg font-semibold leading-6">
                    <TaskTypeIcon task={task} locale={locale} fallbackLabel={t[task.kind]} />
                    <span className="min-w-0 break-words">{task.title}</span>
                </h2>
                <div className="flex items-center gap-3">
                    <Status value={task.status} progress={task.progress} disposition={task.pipelineDisposition} t={t} />
                    <span className="text-xs text-muted-foreground">
                        {t[task.kind]} · {t.revision} {task.revision}
                    </span>
                </div>
            </div>
            <Tabs value={tab} onValueChange={setTab} className="min-h-0">
                <TabsList aria-label={t.detailLabel}>
                    {(['overview', 'history', 'outputs'] as const).map((value) => (
                        <TabsTrigger key={value} value={value}>
                            {t[value]}
                            {value === 'history' && (task.executionCount ?? attempts.length) > 0 && (
                                <Badge variant="secondary">{task.executionCount ?? attempts.length}</Badge>
                            )}
                        </TabsTrigger>
                    ))}
                </TabsList>
                <TabsContent value={tab} className="min-h-0 space-y-3 overflow-y-auto">
                    {error && (
                        <p
                            role="alert"
                            className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
                        >
                            {error}
                        </p>
                    )}
                    <div className="space-y-2 text-xs">
                        <div className="flex items-center gap-3">
                            <span className="w-20 shrink-0 text-muted-foreground">{t.assignee}</span>
                            <Bot className="size-4 shrink-0 text-muted-foreground" />
                            <span className="min-w-0 break-words">{owner(task, t.unassigned, t.unnamedAssistant)}</span>
                        </div>
                        <div className="flex items-start gap-3">
                            <span className="w-20 shrink-0 pt-1 text-muted-foreground">{t.predecessors}</span>
                            <div className="min-w-0 flex-1">
                                {task.predecessorIds.length ? (
                                    task.predecessorIds.map((id) => {
                                        const item = graph.tasks.find((task) => task.id === id)
                                        return item ? (
                                            <Button
                                                key={id}
                                                onClick={() => select(item)}
                                                variant="ghost"
                                                size="sm"
                                                className="w-full justify-start"
                                            >
                                                <GitBranch className="size-3.5 shrink-0" />
                                                <span className="flex-1 truncate" title={item.title}>
                                                    {item.title}
                                                </span>
                                                <ChevronRight className="size-3.5" />
                                            </Button>
                                        ) : null
                                    })
                                ) : (
                                    <span className="leading-6 text-muted-foreground">{t.noDependencies}</span>
                                )}
                            </div>
                        </div>
                    </div>
                    {task.diagnostic && (
                        <p className="rounded-md bg-destructive/5 p-3 text-sm text-destructive">{task.diagnostic}</p>
                    )}
                    {(tab === 'history' || tab === 'outputs') && (
                        <TaskExecutionHistory
                            key={task.id + ':' + tab}
                            pipeline={task.controlKind === 'pipeline'}
                            taskId={task.id}
                            executionVersion={task.executionVersion ?? graph.cursor}
                            locale={locale}
                            section={tab}
                            permissions={permissions}
                        />
                    )}
                    {tab === 'overview' && (
                        <div className="space-y-4 border-t pt-4" title={canEdit ? undefined : t.readOnlyHint}>
                            {revision !== task.revision && (
                                <div role="status" className="space-y-2 rounded-md bg-muted p-3 text-sm">
                                    <p>{t.conflict}</p>
                                    <Button variant="outline" size="sm" onClick={reload}>
                                        {t.reload}
                                    </Button>
                                </div>
                            )}
                            <div className="space-y-2">
                                <Label htmlFor="plan-start">{t.start}</Label>
                                <Input
                                    id="plan-start"
                                    type="datetime-local"
                                    disabled={!canEdit}
                                    value={start}
                                    onChange={(event) => {
                                        edit()
                                        setStart(event.target.value)
                                    }}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="plan-duration">{t.duration}</Label>
                                <Input
                                    id="plan-duration"
                                    type="number"
                                    min="0"
                                    disabled={!canEdit}
                                    value={minutes}
                                    onChange={(event) => {
                                        edit()
                                        setMinutes(event.target.value)
                                    }}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>{t.parent}</Label>
                                <Choice
                                    label={t.parent}
                                    value={parent}
                                    className="w-full"
                                    disabled={!canEdit || !!task.providerKey}
                                    options={[
                                        { value: 'none', label: t.noParent },
                                        ...graph.tasks
                                            .filter((item) => item.id !== task.id)
                                            .map((item) => ({ value: item.id, label: item.title }))
                                    ]}
                                    onChange={(value) => {
                                        edit()
                                        setParent(value)
                                    }}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>{t.predecessors}</Label>
                                <DropdownMenu>
                                    <DropdownMenuTrigger
                                        disabled={!canEdit || !!task.providerKey}
                                        className={buttonVariants({ variant: 'outline' })}
                                    >
                                        {t.predecessors} · {dependencies.length}
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent className="max-h-72 max-w-80 overflow-y-auto">
                                        {graph.tasks
                                            .filter((item) => item.id !== task.id)
                                            .map((item) => (
                                                <DropdownMenuCheckboxItem
                                                    key={item.id}
                                                    checked={dependencies.includes(item.id)}
                                                    onSelect={(event) => event.preventDefault()}
                                                    onCheckedChange={(checked) => {
                                                        edit()
                                                        setDependencies(
                                                            checked
                                                                ? [...dependencies, item.id]
                                                                : dependencies.filter((id) => id !== item.id)
                                                        )
                                                    }}
                                                >
                                                    {item.title}
                                                </DropdownMenuCheckboxItem>
                                            ))}
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </div>
                            {task.providerKey && <p className="text-xs leading-5 text-muted-foreground">{t.managed}</p>}
                            <fieldset
                                disabled={!canEdit}
                                title={!canEdit ? t.readOnlyHint : undefined}
                                className="space-y-2 disabled:cursor-not-allowed"
                            >
                                <p className="text-xs leading-5 text-muted-foreground">
                                    {canEdit ? t.planNote : t.readOnlyHint}
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        variant="outline"
                                        disabled={!canEdit || !!busy}
                                        onClick={() =>
                                            void act('preview', () => {
                                                const draft = patch()
                                                setImpact(
                                                    forecastProjectTasks(
                                                        graph.tasks.map((item) =>
                                                            item.id === task.id ? { ...item, ...draft } : item
                                                        ),
                                                        task.id
                                                    )
                                                        .filter((item) => item.affected && item.taskId !== task.id)
                                                        .map((item) => ({ id: item.taskId, end: item.endAt }))
                                                )
                                            })
                                        }
                                    >
                                        {t.preview}
                                    </Button>
                                    <Button
                                        disabled={!canEdit || !!busy || !dirty}
                                        onClick={() =>
                                            void act('save', async () => {
                                                const result = z
                                                    .object({ success: z.literal(true), data: graphSchema })
                                                    .parse(
                                                        await request('executeAction', {
                                                            actionKey: 'change',
                                                            input: patch()
                                                        })
                                                    )
                                                onGraph(result.data)
                                                const updated = result.data.tasks.find((item) => item.id === task.id)
                                                if (updated) setRevision(updated.revision)
                                                setDirty(false)
                                                setSaved(true)
                                            })
                                        }
                                    >
                                        {busy === 'save' ? t.saving : t.save}
                                    </Button>
                                </div>
                            </fieldset>
                            {saved && (
                                <p role="status" className="text-sm text-[var(--success)]">
                                    {t.saved}
                                </p>
                            )}
                            {dirty && <p className="text-xs text-muted-foreground">{t.unsaved}</p>}
                            {impact && (
                                <div className="space-y-2 rounded-md bg-muted/50 p-3">
                                    <h3 className="text-sm font-semibold">{t.impacted}</h3>
                                    {impact.length ? (
                                        impact.map((item) => (
                                            <p key={item.id} className="text-xs leading-5">
                                                {graph.tasks.find((task) => task.id === item.id)?.title} →{' '}
                                                {dateTime(item.end, locale)}
                                            </p>
                                        ))
                                    ) : (
                                        <p className="text-xs text-muted-foreground">{t.noImpact}</p>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </TabsContent>
            </Tabs>
        </div>
    )
}
