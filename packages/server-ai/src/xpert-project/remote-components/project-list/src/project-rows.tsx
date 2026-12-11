import { Fragment } from 'react'
import { ConversationTree, conversationKey, type TreeOpen } from './conversation-tree'
import { useTreeContext } from './use-tree'
import { treeLabels } from './tree-labels'
import {
    ArrowUpRight,
    ChevronDown,
    ChevronRight,
    Circle,
    CircleAlert,
    Folder,
    LoaderCircle,
    MessageSquare,
    Pause,
    UserRound
} from '@/icons/hugeicons'
import { Avatar, AvatarFallback, AvatarImage, Badge, Button } from '@xpert-ai/shadcn-ui'
import { PROJECT_CONFIGURATION_VIEW } from '@xpert-ai/contracts'
import { labels, typeLabel, type Conversation, type Creator, type Project } from './model'
import type { ConversationPage } from './use-conversations'

function Attribution({ creator, locale }: { creator: Creator; locale: string }) {
    return (
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Avatar className="size-5 shrink-0">
                {creator?.imageUrl && <AvatarImage src={creator.imageUrl} alt="" />}
                <AvatarFallback>
                    <UserRound aria-hidden="true" className="size-3" />
                </AvatarFallback>
            </Avatar>
            <span className="break-words">{creator?.name || labels(locale).unknownCreator}</span>
        </span>
    )
}

function ConversationStatus({ status, locale }: { status: Conversation['status']; locale: string }) {
    const t = labels(locale)
    const name =
        status === 'idle' ||
        status === 'busy' ||
        status === 'pausing' ||
        status === 'paused' ||
        status === 'interrupted' ||
        status === 'error'
            ? t[status]
            : t.unknownStatus
    const Icon =
        status === 'busy' || status === 'pausing'
            ? LoaderCircle
            : status === 'paused'
              ? Pause
              : status === 'error' || status === 'interrupted'
                ? CircleAlert
                : Circle
    return (
        <span
            className={`inline-flex items-center gap-1 text-xs ${status === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}
        >
            <Icon
                aria-hidden="true"
                className={`size-3 ${status === 'busy' || status === 'pausing' ? 'motion-safe:animate-spin' : ''}`}
            />
            {name}
        </span>
    )
}

export function ProjectRows({
    project,
    locale,
    expanded,
    children,
    busy,
    toggle,
    load,
    openProject,
    openConversation,
    updatedAt,
    openTree
}: {
    project: Project
    locale: string
    expanded: boolean
    children?: ConversationPage
    busy: boolean
    toggle: (expanded: boolean) => void
    load: (page: number, retry?: boolean) => void
    openProject: (viewKey: string) => void
    openConversation: (row: Conversation) => void
    openTree: TreeOpen
    updatedAt: (iso: string) => string
}) {
    const t = labels(locale),
        tt = treeLabels(locale),
        tree = useTreeContext()
    return (
        <>
            <tr className="border-b align-top">
                <th scope="row" className="px-3 py-4 text-left font-normal">
                    <div className="flex items-start gap-2">
                        <Button
                            variant="ghost"
                            size="icon"
                            className="size-7 shrink-0"
                            aria-expanded={expanded}
                            aria-label={`${expanded ? t.collapse : t.expand} · ${project.name}`}
                            onClick={() => toggle(!expanded)}
                            onKeyDown={(event) => {
                                if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                                    event.preventDefault()
                                    toggle(event.key === 'ArrowRight')
                                }
                            }}
                        >
                            {expanded ? <ChevronDown /> : <ChevronRight />}
                        </Button>
                        <Folder aria-hidden="true" className="mt-1 hidden size-4 shrink-0 sm:block" />
                        <div className="min-w-0 break-words">
                            <span className="font-semibold">{project.name}</span>
                            {project.description && (
                                <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                                    {project.description}
                                </p>
                            )}
                            <p className="mt-1 text-xs text-muted-foreground md:hidden">
                                {typeLabel(project, project.typeTitle, locale)}
                            </p>
                            <div className="mt-1 sm:hidden">
                                <Attribution creator={project.creator} locale={locale} />
                            </div>
                            <div className="mt-1 lg:hidden">
                                <Badge variant="secondary">{t[project.myRole]}</Badge>
                            </div>
                        </div>
                    </div>
                </th>
                <td className="hidden px-3 py-4 md:table-cell">{typeLabel(project, project.typeTitle, locale)}</td>
                <td className="hidden px-3 py-4 sm:table-cell">
                    <Attribution creator={project.creator} locale={locale} />
                </td>
                <td className="hidden px-3 py-4 lg:table-cell">
                    <Badge variant="secondary" className="whitespace-nowrap">
                        {t[project.myRole]}
                    </Badge>
                </td>
                <td className="hidden whitespace-nowrap px-3 py-4 text-muted-foreground xl:table-cell">
                    <time dateTime={project.updatedAt}>{updatedAt(project.updatedAt)}</time>
                </td>
                <td className="px-3 py-4">
                    <div className="flex flex-wrap justify-end gap-1.5">
                        {project.canEdit && (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => openProject(PROJECT_CONFIGURATION_VIEW)}
                            >
                                {t.configure}
                            </Button>
                        )}
                        {project.archived ? (
                            <span className="text-xs text-muted-foreground">{t.archived}</span>
                        ) : (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => openProject('platform.project-tasks__timeline')}
                            >
                                {t.open}
                                <ArrowUpRight aria-hidden="true" />
                            </Button>
                        )}
                    </div>
                </td>
            </tr>
            {expanded && (
                <>
                    {children?.items.map((row) => (
                        <Fragment key={row.id}>
                            <tr data-conversation-id={row.id} className="border-b bg-muted/20 align-top">
                                <th scope="row" className="py-3 pl-11 pr-3 text-left font-normal sm:pl-14">
                                    <div className="flex min-w-0 items-start gap-2">
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="size-7 shrink-0"
                                            aria-expanded={tree.state.expanded.includes(conversationKey(row.id))}
                                            aria-label={`${tree.state.expanded.includes(conversationKey(row.id)) ? tt.collapse : tt.expand} · ${row.title || t.untitled}`}
                                            onClick={() =>
                                                tree.toggle(
                                                    conversationKey(row.id),
                                                    !tree.state.expanded.includes(conversationKey(row.id))
                                                )
                                            }
                                            onKeyDown={(event) => {
                                                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                                                    event.preventDefault()
                                                    tree.toggle(conversationKey(row.id), event.key === 'ArrowRight')
                                                }
                                            }}
                                        >
                                            {tree.state.expanded.includes(conversationKey(row.id)) ? (
                                                <ChevronDown />
                                            ) : (
                                                <ChevronRight />
                                            )}
                                        </Button>
                                        <MessageSquare
                                            aria-hidden="true"
                                            className="mt-1 size-4 shrink-0 text-muted-foreground"
                                        />
                                        <div className="min-w-0 break-words">
                                            <span className="line-clamp-2 font-medium">{row.title || t.untitled}</span>
                                            <p className="mt-1 text-xs text-muted-foreground">
                                                {row.assistantName || t.unknownAssistant}
                                            </p>
                                            <div className="mt-1">
                                                <ConversationStatus status={row.status} locale={locale} />
                                            </div>
                                            <div className="mt-1 sm:hidden">
                                                <Attribution creator={row.creator} locale={locale} />
                                            </div>
                                            <time
                                                className="mt-1 block text-xs text-muted-foreground xl:hidden"
                                                dateTime={row.updatedAt}
                                            >
                                                {updatedAt(row.updatedAt)}
                                            </time>
                                        </div>
                                    </div>
                                </th>
                                <td className="hidden px-3 py-3 text-xs text-muted-foreground md:table-cell">
                                    {t.conversations}
                                </td>
                                <td className="hidden px-3 py-3 sm:table-cell">
                                    <Attribution creator={row.creator} locale={locale} />
                                </td>
                                <td className="hidden lg:table-cell" />
                                <td className="hidden whitespace-nowrap px-3 py-3 text-muted-foreground xl:table-cell">
                                    <time dateTime={row.updatedAt}>{updatedAt(row.updatedAt)}</time>
                                </td>
                                <td className="px-3 py-3 text-right">
                                    {row.threadId ? (
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            disabled={busy}
                                            onClick={() => openConversation(row)}
                                        >
                                            {t.openConversation}
                                            <ArrowUpRight aria-hidden="true" />
                                        </Button>
                                    ) : (
                                        <span className="text-xs text-muted-foreground">{t.unavailable}</span>
                                    )}
                                </td>
                            </tr>
                            {tree.state.expanded.includes(conversationKey(row.id)) && (
                                <ConversationTree
                                    conversationId={row.id}
                                    projectId={project.id}
                                    locale={locale}
                                    open={openTree}
                                    busy={busy}
                                />
                            )}
                        </Fragment>
                    ))}
                    <tr className="border-b bg-muted/20">
                        <td colSpan={6} className="py-2 pl-11 pr-3 sm:pl-14">
                            {!children || children.loading ? (
                                <p role="status" className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
                                    <LoaderCircle aria-hidden="true" className="size-3 motion-safe:animate-spin" />
                                    {t.loadingConversations}
                                </p>
                            ) : children.error ? (
                                <div
                                    role="alert"
                                    className="flex flex-wrap items-center gap-2 text-sm text-destructive"
                                >
                                    {children.error}
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => load(children.requestedPage, true)}
                                    >
                                        {t.retry}
                                    </Button>
                                </div>
                            ) : !children.items.length ? (
                                <p role="status" className="py-1 text-xs text-muted-foreground">
                                    {t.emptyConversations}
                                </p>
                            ) : (
                                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                                    <span>
                                        {t.conversations} {children.items.length} / {children.total}
                                    </span>
                                    {children.page * 20 < children.total && (
                                        <Button size="sm" variant="ghost" onClick={() => load(children.page + 1)}>
                                            {t.more}
                                        </Button>
                                    )}
                                </div>
                            )}
                        </td>
                    </tr>
                </>
            )}
        </>
    )
}
