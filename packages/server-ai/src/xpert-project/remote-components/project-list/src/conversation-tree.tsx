import { useEffect } from 'react'
import {
    ChevronDown,
    ChevronRight,
    ArrowUpRight,
    LoaderCircle,
    File,
    ListTodo,
    Activity,
    CircleAlert
} from '@/icons/hugeicons'
import { Button, Badge } from '@xpert-ai/shadcn-ui'
import { treeLabels, statusLabel } from './tree-labels'
import { useTreeContext } from './use-tree'
import type { TreeNode, TreeParameters } from '../../../../chat-conversation/project-tree/schema'

export type TreeOpen = (row: TreeNode, conversationId: string, projectId: string) => void
export const conversationKey = (id: string) => `${id}/overview`
function childQuery(node: TreeNode, parameters: TreeParameters): TreeParameters | null {
    if (node.kind === 'tasks' || node.kind === 'executions' || node.kind === 'outputs' || node.kind === 'pending')
        return { ...parameters, section: node.kind, parentId: undefined }
    if (node.kind === 'task') return { ...parameters, section: 'attempts', parentId: node.id }
    if (node.kind === 'attempt') return { ...parameters, section: 'attempt-children', parentId: node.id }
    if (node.kind === 'execution') return { ...parameters, section: 'children', parentId: node.id }
    return null
}
export function ConversationTree({
    conversationId,
    projectId,
    locale,
    open,
    busy
}: {
    conversationId: string
    projectId: string
    locale: string
    open: TreeOpen
    busy: boolean
}) {
    return (
        <tr className="border-b bg-muted/20">
            <td colSpan={6} className="py-2 pl-11 pr-3 sm:pl-14">
                <BranchList
                    parameters={{ operation: 'conversation-tree', projectId, conversationId, section: 'overview' }}
                    locale={locale}
                    open={open}
                    busy={busy}
                    depth={0}
                />
            </td>
        </tr>
    )
}
function BranchList({
    parameters,
    locale,
    open,
    busy,
    depth
}: {
    parameters: TreeParameters
    locale: string
    open: TreeOpen
    busy: boolean
    depth: number
}) {
    const tree = useTreeContext(),
        t = treeLabels(locale)
    const key = `${parameters.conversationId}/${parameters.section}${parameters.parentId ? '/' + parameters.parentId : ''}`
    const branch = tree.entries[key]
    const targetPages = tree.state.pages[key] ?? 1
    useEffect(() => {
        if (!branch) void tree.load(key, parameters)
        else if (!branch.loading && !branch.error && branch.nextCursor && branch.pages < targetPages)
            void tree.load(key, parameters, true)
    }, [branch, key, targetPages, tree.load])
    return (
        <div>
            {branch?.coverage && (
                <p className="mb-2 text-xs text-muted-foreground">
                    {branch.coverage === 'recorded_outputs' ? t.coverage : t.currentThread}
                </p>
            )}
            <ul className="space-y-1">
                {branch?.items.map((node) => {
                    const child = childQuery(node, parameters)
                    const childKey = child
                        ? `${child.conversationId}/${child.section}${child.parentId ? '/' + child.parentId : ''}`
                        : ''
                    const expanded = node.expandable && !!child && depth < 8 && tree.state.expanded.includes(childKey)
                    const expandable = node.expandable && !!child && depth < 8
                    const group = ['tasks', 'executions', 'outputs', 'pending'].includes(node.kind)
                    const Icon =
                        node.kind === 'task' || node.kind === 'tasks'
                            ? ListTodo
                            : node.kind === 'output' || node.kind === 'outputs'
                              ? File
                              : node.kind === 'pending' || node.kind === 'attention'
                                ? CircleAlert
                                : Activity
                    const title = group ? t[node.kind as 'tasks' | 'executions' | 'outputs' | 'pending'] : node.title
                    return (
                        <li key={node.id} data-tree-node-id={node.id} className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 rounded px-1 py-1.5 hover:bg-muted/50">
                                {expandable ? (
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="size-7 shrink-0"
                                        aria-expanded={expanded}
                                        aria-label={`${expanded ? t.collapse : t.expand} · ${title}`}
                                        onClick={() => tree.toggle(childKey, !expanded)}
                                        onKeyDown={(event) => {
                                            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                                                event.preventDefault()
                                                tree.toggle(childKey, event.key === 'ArrowRight')
                                            }
                                        }}
                                    >
                                        {expanded ? <ChevronDown /> : <ChevronRight />}
                                    </Button>
                                ) : (
                                    <span className="w-7 shrink-0" />
                                )}
                                <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                                <span className={`min-w-0 flex-1 break-words text-sm ${group ? 'font-medium' : ''}`}>
                                    {title}
                                </span>
                                {node.status && <Badge variant="secondary">{statusLabel(node.status, locale)}</Badge>}
                                {node.relations?.map((relation) => (
                                    <span key={relation} className="text-xs text-muted-foreground">
                                        {statusLabel(relation, locale)}
                                    </span>
                                ))}
                                {node.resourceType === 'workspace_file' && (
                                    <span className="text-xs text-muted-foreground">{t.currentFile}</span>
                                )}
                                {node.versionId && (
                                    <span title={node.versionId} className="text-xs text-muted-foreground">
                                        {t.version}
                                    </span>
                                )}
                                {!group && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() => open(node, parameters.conversationId, parameters.projectId)}
                                    >
                                        {node.kind === 'attention'
                                            ? t.handle
                                            : node.kind === 'output'
                                              ? t.source
                                              : t.open}
                                        <ArrowUpRight aria-hidden="true" />
                                    </Button>
                                )}
                            </div>
                            {expanded && child && (
                                <div className="ml-3 border-l pl-2 sm:ml-6 sm:pl-3">
                                    <BranchList
                                        parameters={child}
                                        locale={locale}
                                        open={open}
                                        busy={busy}
                                        depth={depth + 1}
                                    />
                                </div>
                            )}
                            {node.expandable && depth >= 8 && (
                                <p className="text-xs text-muted-foreground">{t.depth}</p>
                            )}
                        </li>
                    )
                })}
            </ul>
            {!branch || branch.loading ? (
                <p role="status" className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                    <LoaderCircle className="size-3 motion-safe:animate-spin" />
                    {t.loading}
                </p>
            ) : branch.error ? (
                <div role="alert" className="flex items-center gap-2 py-2 text-sm text-destructive">
                    {branch.error}
                    <Button size="sm" variant="outline" onClick={() => void tree.load(key, parameters, false, true)}>
                        {t.retry}
                    </Button>
                </div>
            ) : !branch.items.length ? (
                <p role="status" className="py-2 text-xs text-muted-foreground">
                    {t.empty}
                </p>
            ) : null}
            {branch?.nextCursor && !branch.loading && !branch.error && (
                <Button size="sm" variant="ghost" onClick={() => void tree.load(key, parameters, true)}>
                    {t.more}
                </Button>
            )}
        </div>
    )
}
