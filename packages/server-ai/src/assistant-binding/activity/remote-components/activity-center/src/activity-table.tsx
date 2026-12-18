import { Fragment, type ReactNode } from 'react'
import { Badge, Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@xpert-ai/shadcn-ui'
import { Bot, ChevronDown, ChevronRight, Folder, Terminal } from '@/icons/hugeicons'
import { name, reason, type Labels } from './labels'
import { time, type ActivityWork, type Snapshot, type Options } from './model'
import { AssistantPortrait, KindIcon, StateBadge } from './presentation'
import { groupActivities } from './state'
import { duration } from './evidence'

export function ActivityTable({
    t,
    data,
    group,
    history,
    closed,
    collapse,
    expanded,
    expand,
    actions
}: {
    t: Labels
    data: Snapshot
    group: Options['group']
    history: boolean
    closed: string[]
    collapse: (ids: string[]) => void
    expanded?: string
    expand: (key?: string) => void
    actions: (work: ActivityWork) => ReactNode
}) {
    const GroupIcon = group === 'assistant' ? Bot : group === 'project' ? Folder : Terminal
    return (
        <div className="px-3 pb-4 sm:px-6 [&>[data-slot=table-container]]:overflow-visible">
            <Table className="table-fixed max-md:block max-md:[&_tbody]:block max-md:[&_tr]:block max-md:[&_td[colspan]]:block">
                <TableHeader className="sticky top-0 z-10 bg-background max-md:sr-only">
                    <TableRow className="hover:bg-transparent [&>th]:h-9 [&>th]:text-xs [&>th]:text-muted-foreground">
                        <TableHead className="pl-3">{t.Task}</TableHead>
                        <TableHead className="hidden w-[17%] md:table-cell">{t.Runtime}</TableHead>
                        <TableHead className="w-26 md:w-[17%]">{t.State}</TableHead>
                        <TableHead className="hidden w-[17%] md:table-cell">{t.Progress}</TableHead>
                        <TableHead className="hidden w-[12%] md:table-cell">{t.Elapsed}</TableHead>
                    </TableRow>
                </TableHeader>
                {groupActivities(data.items, group).map((g) => {
                    const collapsed = closed.includes(g.id)
                    return (
                        <TableBody key={g.id}>
                            <TableRow className="border-0 hover:bg-transparent has-aria-expanded:bg-transparent">
                                <TableCell colSpan={5} className="p-0 pt-2">
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        className="h-9 w-full justify-start gap-2 bg-muted/70 px-3 hover:bg-muted"
                                        aria-expanded={!collapsed}
                                        onClick={() =>
                                            collapse(collapsed ? closed.filter((id) => id !== g.id) : [...closed, g.id])
                                        }
                                    >
                                        {collapsed ? <ChevronRight /> : <ChevronDown />}
                                        {group === 'assistant' && g.id && g.name ? (
                                            <AssistantPortrait avatar={data.avatars?.[g.id]} name={g.name} />
                                        ) : (
                                            <GroupIcon className="text-muted-foreground" />
                                        )}
                                        <span className="truncate">{g.name || t.Ungrouped}</span>
                                        <Badge
                                            variant="outline"
                                            className="rounded-md bg-background px-1.5 text-muted-foreground tabular-nums"
                                        >
                                            {g.items.length}
                                        </Badge>
                                    </Button>
                                </TableCell>
                            </TableRow>
                            {!collapsed &&
                                g.items.map((w) => {
                                    const visible = expanded === w.key
                                    const runtime =
                                        w.primary.provider || w.primary.executor?.name || t.Kind[w.primary.kind]
                                    return (
                                        <Fragment key={w.key}>
                                            <TableRow
                                                data-state={visible ? 'selected' : undefined}
                                                className="relative max-md:grid! max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center border-border/70 focus-within:bg-muted/50 data-[state=selected]:border-transparent data-[state=selected]:bg-muted/35"
                                            >
                                                <TableCell className="p-0">
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        aria-expanded={visible}
                                                        className="h-auto w-full justify-start gap-2 rounded-none px-2 py-2.5 text-left font-normal after:absolute after:inset-0 hover:bg-transparent sm:px-3"
                                                        onClick={() => expand(visible ? undefined : w.key)}
                                                    >
                                                        {visible ? <ChevronDown /> : <ChevronRight />}
                                                        <KindIcon kind={w.kind} label={t.Kind[w.kind]} />
                                                        <span className="min-w-0">
                                                            <span
                                                                className="block truncate font-medium"
                                                                title={name(w, t)}
                                                            >
                                                                {name(w, t)}
                                                            </span>
                                                            <span className="block truncate text-xs text-muted-foreground">
                                                                {w.project?.name || t.Kind[w.kind]}
                                                            </span>
                                                        </span>
                                                    </Button>
                                                </TableCell>
                                                <TableCell className="hidden truncate md:table-cell" title={runtime}>
                                                    {runtime}
                                                </TableCell>
                                                <TableCell className="max-md:max-w-28 max-md:px-0 max-md:text-right">
                                                    <StateBadge n={w} t={t} />
                                                </TableCell>
                                                <TableCell className="hidden truncate text-xs text-muted-foreground tabular-nums md:table-cell">
                                                    {time(w.latest, history)}
                                                </TableCell>
                                                <TableCell className="hidden truncate text-xs text-muted-foreground tabular-nums md:table-cell">
                                                    {duration(w, data.observedAt, history)}
                                                </TableCell>
                                            </TableRow>
                                            {visible && (
                                                <TableRow className="bg-muted/35">
                                                    <TableCell
                                                        colSpan={5}
                                                        className="px-4 pt-0 pb-3 whitespace-normal sm:pl-20"
                                                    >
                                                        <div className="flex flex-wrap items-center gap-3">
                                                            <span className="mr-auto text-muted-foreground">
                                                                {w.primary.key !== w.key ? (
                                                                    <>
                                                                        {name(w.primary, t)} · {reason(w.primary, t)}
                                                                    </>
                                                                ) : w.slow || w.diagnostics ? (
                                                                    reason(w, t)
                                                                ) : (
                                                                    w.assistant?.name || t.Kind[w.kind]
                                                                )}
                                                            </span>
                                                            {actions(w)}
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                            )}
                                        </Fragment>
                                    )
                                })}
                        </TableBody>
                    )
                })}
            </Table>
        </div>
    )
}
