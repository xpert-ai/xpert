import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
    Search,
    ListFilter,
    Columns3,
    RotateCcw,
    ChevronDown,
    ChevronsDownUp,
    ChevronsUpDown,
    MoreHorizontal,
    GitBranch,
    Workflow,
    List,
    CircleDot,
    CircleDashed,
    Users,
    Bot,
    Tags,
    Layers,
    ListOrdered,
    ArrowDownAZ,
    CalendarDays,
    History,
    type RoundedIcon
} from '@/icons/hugeicons'
import {
    Button,
    Input,
    Popover,
    PopoverTrigger,
    PopoverContent,
    Checkbox,
    Label,
    cn,
    buttonVariants,
    DropdownMenu,
    DropdownMenuTrigger,
    DropdownMenuContent,
    DropdownMenuCheckboxItem,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubTrigger,
    DropdownMenuSubContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem
} from '@xpert-ai/shadcn-ui'
import type { Node } from './bridge'
import type { Texts } from './i18n'
import { PipelineInstanceSelect } from './pipeline/instance-select'
import { pipelineTexts } from './pipeline/i18n'
import { type Filters, type Grouping, type Sort, type View, statuses, owner } from './model'
import { Choice, IconButton } from './ui'
import { AssigneeAvatar } from './assignee'
import { taskKindIcon } from './task-type-icon'
import { ExecutionLegend } from './execution-legend'
import { TimelineControls, TimelineMenuItems, type TimelineControlsProps } from './timeline-controls'

export type Fields = { status: boolean; assignee: boolean; attempts: boolean; dates: boolean }
type ToolbarOption<T extends string> = { value: T; label: string; icon: RoundedIcon }

function assigneeOptions(tasks: Node[], t: Texts) {
    const owners = new Map<string, Node>()
    for (const task of tasks) {
        const id = task.assigneeXpertId ?? 'unassigned'
        if (task.assigneeAvatar || !owners.get(id)?.assigneeAvatar) owners.set(id, task)
    }
    return [
        { value: 'all', label: t.all, leading: <Users aria-hidden className="size-5 text-muted-foreground" /> },
        ...Array.from(owners, ([value, task]) => ({
            value,
            label: owner(task, t.unassigned, t.unnamedAssistant),
            leading: task.assigneeXpertId ? (
                <AssigneeAvatar avatar={task.assigneeAvatar} className="size-5 text-xs" />
            ) : (
                <CircleDashed aria-hidden className="size-5 text-muted-foreground" />
            )
        }))
    ]
}

function ChoiceSubmenu({
    label,
    value,
    options,
    onChange
}: {
    label: string
    value: string
    options: ToolbarOption<string>[]
    onChange: (value: string) => void
}) {
    const current = options.find((option) => option.value === value)
    if (!current) return null
    return (
        <DropdownMenuSub>
            <DropdownMenuSubTrigger aria-label={`${label}: ${current.label}`}>
                <current.icon aria-hidden className="size-4 text-muted-foreground" />
                {current.label}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
                <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
                    {options.map(({ value, label, icon: Icon }) => (
                        <DropdownMenuRadioItem key={value} value={value}>
                            <Icon aria-hidden className="size-4 text-muted-foreground" />
                            {label}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
        </DropdownMenuSub>
    )
}

export function Toolbar({
    t,
    locale,
    tasks,
    view,
    filters,
    setFilters,
    grouping,
    setGrouping,
    sort,
    setSort,
    fields,
    setFields,
    collapseAll,
    expandAll,
    timeline
}: {
    t: Texts
    locale: string
    tasks: Node[]
    view: View
    filters: Filters
    setFilters: (value: Filters) => void
    grouping: Grouping
    setGrouping: (value: Grouping) => void
    sort: Sort
    setSort: (value: Sort) => void
    fields: Fields
    setFields: (fields: Fields) => void
    collapseAll: () => void
    expandAll: () => void
    timeline?: TimelineControlsProps
}) {
    const toolbar = useRef<HTMLDivElement>(null)
    const [width, setWidth] = useState(0)
    useLayoutEffect(() => {
        const element = toolbar.current
        if (!element) return
        const observer = new ResizeObserver(() =>
            setWidth(element.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize))
        )
        observer.observe(element)
        return () => observer.disconnect()
    }, [])
    const wide = width >= (timeline ? 108 : 66)
    const showTimeline = width >= 44
    const hierarchical = view !== 'board' && (grouping === 'hierarchy' || grouping === 'pipelineStage')
    const groups: ToolbarOption<Grouping>[] = [
        { value: 'hierarchy', label: t.hierarchy, icon: GitBranch },
        { value: 'pipelineStage', label: t.pipelineStage, icon: Workflow },
        { value: 'none', label: t.none, icon: List },
        { value: 'status', label: t.status, icon: CircleDot },
        { value: 'assignee', label: t.assignee, icon: Bot },
        { value: 'kind', label: t.kind, icon: Tags }
    ]
    const sorts: ToolbarOption<Sort>[] = [
        { value: 'source', label: t.sourceOrder, icon: ListOrdered },
        { value: 'title', label: t.titleOrder, icon: ArrowDownAZ },
        { value: 'start', label: t.startOrder, icon: CalendarDays }
    ]
    const changeGrouping = (value: string) => {
        const choice = groups.find((item) => item.value === value)
        if (choice) setGrouping(choice.value)
    }
    const changeSort = (value: string) => {
        if (value === 'source' || value === 'title' || value === 'start') setSort(value)
    }
    const fieldOptions: ToolbarOption<keyof Fields>[] = [
        { value: 'status', label: t.status, icon: CircleDot },
        { value: 'assignee', label: t.assignee, icon: Bot },
        { value: 'attempts', label: t.history, icon: History },
        { value: 'dates', label: t.planned, icon: CalendarDays }
    ]
    const fieldItems = fieldOptions
        .filter(({ value }) => view !== 'gantt' || value === 'status' || value === 'assignee')
        .map(({ value: key, label, icon: Icon }) => (
            <DropdownMenuCheckboxItem
                key={key}
                checked={fields[key]}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) => setFields({ ...fields, [key]: checked })}
            >
                <Icon aria-hidden className="size-4 text-muted-foreground" />
                {label}
            </DropdownMenuCheckboxItem>
        ))
    const count =
        filters.statuses.length +
        Number(!!filters.assignee) +
        Number(!!filters.kind) +
        Number(!!filters.pipelineInstance) +
        Number(!!filters.includeInactive)
    const pipeline = pipelineTexts(locale)
    const owners = useMemo(() => assigneeOptions(tasks, t), [tasks, t])
    return (
        <div
            ref={toolbar}
            role="toolbar"
            aria-label={t.actions}
            className={cn(
                'flex min-w-0 shrink-0 items-center gap-2 border-b px-3 py-1.5 text-sm',
                view !== 'gantt' && 'flex-wrap gap-y-1.5 compact:gap-y-1',
                view === 'board' && 'compact:py-1'
            )}
        >
            <div className={cn('relative min-w-16 max-w-64 flex-1', view === 'board' && 'max-w-80')}>
                <Search
                    aria-hidden
                    className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                    aria-label={t.search}
                    placeholder={t.search}
                    value={filters.search}
                    onChange={(event) => setFilters({ ...filters, search: event.target.value })}
                    className="h-8 pl-8"
                />
            </div>
            <Popover>
                <PopoverTrigger className={buttonVariants({ variant: 'outline', size: 'sm', className: 'shrink-0' })}>
                    <ListFilter />
                    {t.filter}
                    {count > 0 && (
                        <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{count}</span>
                    )}
                </PopoverTrigger>
                <PopoverContent align="start" className="w-72 space-y-4">
                    <p className="font-semibold">{t.filter}</p>
                    {(filters.pipelineInstance || tasks.some((task) => task.pipelineInstanceId)) && (
                        <div className="space-y-1">
                            <Label>{pipeline.instanceFilter}</Label>
                            <PipelineInstanceSelect
                                label={pipeline.instanceFilter}
                                currentTitle={filters.pipelineInstance?.title ?? pipeline.allInstances}
                                instanceId={filters.pipelineInstance?.id ?? null}
                                locale={locale}
                                className="w-full"
                                onSelect={({ id, title }) =>
                                    setFilters({ ...filters, pipelineInstance: { id, title } })
                                }
                                onClear={() => setFilters({ ...filters, pipelineInstance: undefined })}
                            />
                        </div>
                    )}
                    {tasks.some((task) => task.pipelineDisposition && task.pipelineDisposition !== 'active') && (
                        <Label className="gap-2">
                            <Checkbox
                                checked={!!filters.includeInactive}
                                onCheckedChange={(checked) =>
                                    setFilters({ ...filters, includeInactive: checked === true })
                                }
                            />
                            {t.includeInactive}
                        </Label>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                        {statuses.map((status) => (
                            <Label key={status} className="gap-2">
                                <Checkbox
                                    checked={filters.statuses.includes(status)}
                                    onCheckedChange={(checked) =>
                                        setFilters({
                                            ...filters,
                                            statuses: checked
                                                ? [...filters.statuses, status]
                                                : filters.statuses.filter((item) => item !== status)
                                        })
                                    }
                                />
                                {t[status]}
                            </Label>
                        ))}
                    </div>
                    <div className="space-y-1">
                        <Label>{t.assignee}</Label>
                        <Choice
                            label={t.assignee}
                            value={filters.assignee || 'all'}
                            options={owners}
                            onChange={(value) => setFilters({ ...filters, assignee: value === 'all' ? '' : value })}
                            className="w-full"
                        />
                    </div>
                    <div className="space-y-1">
                        <Label>{t.kind}</Label>
                        <Choice
                            label={t.kind}
                            value={filters.kind || 'all'}
                            options={(['all', 'task', 'summary', 'milestone'] as const).map((value) => ({
                                value,
                                label: t[value],
                                icon: value === 'all' ? Layers : taskKindIcon(value)
                            }))}
                            onChange={(value) => setFilters({ ...filters, kind: value === 'all' ? '' : value })}
                            className="w-full"
                        />
                    </div>
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setFilters({ search: filters.search, statuses: [], assignee: '', kind: '' })}
                    >
                        <RotateCcw />
                        {t.clear}
                    </Button>
                </PopoverContent>
            </Popover>
            {(view === 'tree' || (wide && view === 'gantt')) && (
                <Choice label={t.grouping} value={grouping} options={groups} onChange={changeGrouping} />
            )}
            {wide && (
                <>
                    <Choice label={t.sort} value={sort} options={sorts} onChange={changeSort} />
                    {view !== 'board' && (
                        <DropdownMenu>
                            <DropdownMenuTrigger className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
                                <Columns3 />
                                {t.fields}
                                <ChevronDown />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">{fieldItems}</DropdownMenuContent>
                        </DropdownMenu>
                    )}
                    {hierarchical && (
                        <div className="flex shrink-0">
                            <IconButton label={t.expandAll} onClick={expandAll}>
                                <ChevronsUpDown />
                            </IconButton>
                            <IconButton label={t.collapseAll} onClick={collapseAll}>
                                <ChevronsDownUp />
                            </IconButton>
                        </div>
                    )}
                </>
            )}
            {timeline && showTimeline && <TimelineControls controls={timeline} t={t} compact={!wide} />}
            {!wide && (
                <DropdownMenu>
                    <DropdownMenuTrigger
                        aria-label={t.more}
                        title={t.more}
                        className={buttonVariants({ variant: 'ghost', size: 'icon-sm', className: 'shrink-0' })}
                    >
                        <MoreHorizontal />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-64 max-w-[calc(100vw-1rem)]">
                        {view === 'gantt' && (
                            <ChoiceSubmenu
                                label={t.grouping}
                                value={grouping}
                                options={groups}
                                onChange={changeGrouping}
                            />
                        )}
                        <ChoiceSubmenu label={t.sort} value={sort} options={sorts} onChange={changeSort} />
                        {view !== 'board' && (
                            <DropdownMenuSub>
                                <DropdownMenuSubTrigger>
                                    <Columns3 />
                                    {t.fields}
                                </DropdownMenuSubTrigger>
                                <DropdownMenuSubContent>{fieldItems}</DropdownMenuSubContent>
                            </DropdownMenuSub>
                        )}
                        {hierarchical && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={expandAll}>
                                    <ChevronsUpDown />
                                    {t.expandAll}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={collapseAll}>
                                    <ChevronsDownUp />
                                    {t.collapseAll}
                                </DropdownMenuItem>
                            </>
                        )}
                        {timeline && <TimelineMenuItems controls={timeline} t={t} compact={!showTimeline} />}
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
            {view === 'board' && (
                <div className="ml-auto flex min-w-0 basis-full justify-end md:basis-auto">
                    <ExecutionLegend t={t} />
                </div>
            )}
        </div>
    )
}
