import * as React from 'react'
import {
    Badge,
    Button,
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    TablerFoldersIcon,
    Tabs,
    TabsHeader,
    TabsList,
    TabsTrigger,
    Tooltip,
    TooltipContent,
    TooltipTrigger,
    cn
} from '@xpert-ai/shadcn-ui'
import {
    ArrowDownUp,
    BookOpen,
    ChevronLeft,
    ChevronRight,
    FolderPlus,
    RefreshCw,
    Search,
    Settings,
    Upload
} from '@/icons/hugeicons'
import { t } from './i18n'
import type { KnowledgebaseRow } from './types'
import { getAvatarEmoji, getAvatarUrl } from './utils'

export function IconButton(props: React.ComponentProps<typeof Button>) {
    const { title, children, ...rest } = props
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <Button variant="outline" size="icon-sm" aria-label={title} {...rest}>
                    {children}
                </Button>
            </TooltipTrigger>
            {title ? <TooltipContent>{title}</TooltipContent> : null}
        </Tooltip>
    )
}

export function KnowledgebaseEmptyState({ onRefresh }: { onRefresh: () => void }) {
    return (
        <section className="flex max-w-sm flex-col items-center gap-2 px-4 text-center">
            <div className="mb-2 grid size-12 place-items-center rounded-xl bg-muted text-muted-foreground">
                <BookOpen className="size-6" aria-hidden />
            </div>
            <h1 className="text-base font-semibold text-foreground">{t('noKnowledgebase')}</h1>
            <p className="text-sm leading-relaxed">{t('linkKnowledgebaseHint')}</p>
            <Button className="mt-3" variant="outline" size="sm" onClick={onRefresh}>
                <RefreshCw />
                {t('refresh')}
            </Button>
        </section>
    )
}

export function KnowledgebaseHeader({
    knowledgebases,
    current,
    loading,
    saving,
    onChange,
    onManage,
    onRefresh,
    onUpload
}: {
    knowledgebases: KnowledgebaseRow[]
    current: KnowledgebaseRow | null
    saving: boolean
    loading: boolean
    onChange: (id: string) => void
    onManage: () => void
    onRefresh: () => void
    onUpload: () => void
}) {
    const avatar = getAvatarUrl(current?.avatar)
    const emoji = getAvatarEmoji(current?.avatar)
    const name = current?.name || t('knowledgebase')
    return (
        <header className="flex min-h-14 shrink-0 items-center gap-2 border-b px-1 py-3 sm:px-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg" aria-hidden>
                    {avatar ? (
                        <img src={avatar} alt="" className="size-full object-cover" />
                    ) : emoji ? (
                        <span className="text-lg">{emoji}</span>
                    ) : (
                        <TablerFoldersIcon className="size-8 text-success" strokeWidth={1.8} />
                    )}
                </span>
                {knowledgebases.length > 1 ? (
                    <Select disabled={saving} value={current?.id ?? ''} onValueChange={onChange}>
                        <SelectTrigger
                            aria-label={t('knowledgebase')}
                            title={current?.description || name}
                            className="min-w-0 border-transparent px-1.5 text-base font-semibold [&_[data-slot=select-value]]:min-w-0 hover:bg-muted dark:bg-transparent dark:hover:bg-muted"
                        >
                            <SelectValue placeholder={t('knowledgebase')}>
                                <span className="truncate text-base font-semibold">{name}</span>
                            </SelectValue>
                        </SelectTrigger>
                        <SelectContent position="popper" align="start" className="max-w-[min(24rem,90vw)]">
                            {knowledgebases.map((kb) => (
                                <SelectItem key={kb.id} value={kb.id}>
                                    {kb.name || kb.id}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                ) : (
                    <h1 className="truncate text-base font-semibold" title={current?.description || name}>
                        {name}
                    </h1>
                )}
                {current?.documentNum != null ? (
                    <Badge variant="secondary" className="hidden shrink-0 rounded-full px-2 sm:inline-flex">
                        {current.documentNum} {t('docs')}
                    </Badge>
                ) : null}
            </div>
            <IconButton title={t('refresh')} onClick={onRefresh} disabled={loading}>
                <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
            </IconButton>
            {current ? (
                <>
                    <IconButton title={t('manageKnowledgebase')} onClick={onManage}>
                        <Settings className="size-4" />
                    </IconButton>
                    <Button
                        size="sm"
                        aria-label={t('upload')}
                        title={t('upload')}
                        disabled={loading}
                        onClick={onUpload}
                    >
                        <Upload className="size-4" />
                        <span className="max-[480px]:sr-only">{t('upload')}</span>
                    </Button>
                </>
            ) : null}
        </header>
    )
}

type Breadcrumb = { id: string; name?: string }

export function DocumentToolbar({
    graphSupported,
    viewMode,
    onModeChange,
    search,
    onSearch,
    sortMode,
    onSort,
    onNewFolder,
    loading,
    breadcrumb,
    onNavigate,
    selectedCount,
    page,
    pageCount,
    onPageChange
}: {
    graphSupported: boolean
    viewMode: 'documents' | 'graph'
    onModeChange: (mode: 'documents' | 'graph') => void
    search: string
    onSearch: (value: string) => void
    sortMode: 'name' | 'updated'
    onSort: () => void
    onNewFolder: () => void
    loading: boolean
    breadcrumb: Breadcrumb[]
    onNavigate: (id: string | null) => void
    selectedCount: number
    page: number
    pageCount: number
    onPageChange: (page: number) => void
}) {
    const documents = viewMode === 'documents'
    const sortLabel = sortMode === 'updated' ? t('sortByName') : t('sortByUpdated')
    return (
        <Tabs
            value={viewMode}
            onValueChange={(value) => onModeChange(value === 'graph' ? 'graph' : 'documents')}
            className="@container shrink-0 gap-0"
        >
            <TabsHeader className="flex-wrap gap-x-3 gap-y-1 py-1">
                {graphSupported ? (
                    <TabsList variant="line" className="min-h-9 gap-3 [&_[data-state=active]]:font-semibold">
                        <TabsTrigger value="documents">{t('documentsView')}</TabsTrigger>
                        <TabsTrigger value="graph">{t('graphView')}</TabsTrigger>
                    </TabsList>
                ) : (
                    <h2 className="px-2 font-semibold">{t('documentsView')}</h2>
                )}
                {documents ? (
                    <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1 @max-[24rem]:basis-full">
                        <InputGroup className="max-w-48 @max-[24rem]:max-w-none">
                            <InputGroupAddon>
                                <Search aria-hidden />
                            </InputGroupAddon>
                            <InputGroupInput
                                type="search"
                                value={search}
                                aria-label={t('search')}
                                placeholder={t('search')}
                                onChange={(event) => onSearch(event.target.value)}
                            />
                        </InputGroup>
                        <IconButton title={sortLabel} variant="ghost" onClick={onSort}>
                            <ArrowDownUp className="size-4" />
                        </IconButton>
                        <IconButton title={t('newFolder')} variant="ghost" onClick={onNewFolder} disabled={loading}>
                            <FolderPlus className="size-4" />
                        </IconButton>
                    </div>
                ) : null}
            </TabsHeader>
            {documents ? (
                <div className="flex min-h-10 items-center gap-2 px-1 text-xs text-muted-foreground">
                    <nav
                        aria-label={t('allDocuments')}
                        className="flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap"
                    >
                        <Button variant="ghost" size="xs" onClick={() => onNavigate(null)}>
                            {t('allDocuments')}
                        </Button>
                        {breadcrumb.map((item, index) => (
                            <React.Fragment key={item.id}>
                                <ChevronRight className="size-3 shrink-0" />
                                <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => onNavigate(item.id)}
                                    aria-current={index === breadcrumb.length - 1 ? 'page' : undefined}
                                    className="aria-[current=page]:text-foreground"
                                >
                                    <span className="max-w-36 truncate" title={item.name}>
                                        {item.name || item.id}
                                    </span>
                                </Button>
                            </React.Fragment>
                        ))}
                    </nav>
                    <span role="status" className="shrink-0">
                        {selectedCount ? t('selectionCount').replace('{count}', String(selectedCount)) : null}
                    </span>
                    {pageCount > 1 ? (
                        <div className="flex shrink-0 items-center gap-1 tabular-nums">
                            <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={t('previousPage')}
                                disabled={page <= 1 || loading}
                                onClick={() => onPageChange(page - 1)}
                            >
                                <ChevronLeft />
                            </Button>
                            <span>
                                {page} / {pageCount}
                            </span>
                            <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={t('nextPage')}
                                disabled={page >= pageCount || loading}
                                onClick={() => onPageChange(page + 1)}
                            >
                                <ChevronRight />
                            </Button>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </Tabs>
    )
}
