import { copyText } from './clipboard'
import * as React from 'react'
import type { Client, WorkspaceFileScope, XpertWorkspaceFile } from './client'
import {
    Check,
    Copy,
    Download,
    FilePlus2,
    Folders,
    MoreHorizontal,
    Pencil,
    RefreshCw,
    Trash2,
    Upload
} from '@/icons/hugeicons'
import { Button } from '@xpert-ai/shadcn-ui'
import { Input } from '@xpert-ai/shadcn-ui'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@xpert-ai/shadcn-ui'
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel
} from '@xpert-ai/shadcn-ui'
import { useFilesTranslation } from './i18n'
import { WorkspaceFilePreview, type WorkspaceFileTextContent } from './WorkspaceFilePreview'
import { WorkspaceFileTree } from './WorkspaceFileTree'
import { WorkspaceFileBreadcrumbs } from './WorkspaceFileBreadcrumbs'
import { WorkspaceFileSearch } from './WorkspaceFileSearch'
import { ResizableFileSidebar, clampFileSidebarWidth } from './ResizableFileSidebar'
import { useWorkspaceFileTree } from './useWorkspaceFileTree'
import {
    fileName,
    isFolder,
    isOfficeFile,
    normalizeWorkspaceFiles,
    previewKind,
    validRelativePath
} from './workspace-file-utils'
import { downloadBlob } from './download'
export { downloadBlob } from './download'
import './workspace-files.css'
export { fileName, isFolder, validRelativePath } from './workspace-file-utils'

type Props = {
    client: Client
    scope: WorkspaceFileScope | null
    onOpen: (file: XpertWorkspaceFile) => void
    revision?: number
    onPreview?: (file: XpertWorkspaceFile | null) => void
}
export function WorkspaceFiles(props: Props) {
    const { t } = useFilesTranslation()
    return props.scope ? (
        <WorkspaceFilesSession key={JSON.stringify(props.scope)} {...props} scope={props.scope} />
    ) : (
        <p className="p-6 text-sm text-muted-foreground">{t('workbench.start.conversationRequired')}</p>
    )
}
function WorkspaceFilesSession({
    client,
    scope,
    onOpen,
    onPreview,
    revision = 0
}: Props & { scope: WorkspaceFileScope }) {
    const { t } = useFilesTranslation()
    const [path, setPath] = React.useState('')
    const [selected, setSelected] = React.useState<XpertWorkspaceFile | null>(null)
    const [source, setSource] = React.useState(false)
    const [query, setQuery] = React.useState('')
    const [sidebar, setSidebar] = React.useState(true)
    const [containerWidth, setContainerWidth] = React.useState(0)
    const [sidebarWidth, setSidebarWidth] = React.useState(260)
    const [previewText, setPreviewText] = React.useState<WorkspaceFileTextContent | null>(null)
    const [copied, setCopied] = React.useState<'path' | 'content' | null>(null)
    const [copyError, setCopyError] = React.useState('')
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [version, bumpVersion] = React.useReducer((n) => n + 1, 0)
    const [create, setCreate] = React.useState(false)
    const [name, setName] = React.useState('')
    const [deleting, setDeleting] = React.useState<XpertWorkspaceFile | null>(null)
    const input = React.useRef<HTMLInputElement>(null)
    const container = React.useRef<HTMLDivElement>(null)
    React.useEffect(() => {
        const element = container.current
        if (!element) return
        const update = () => setContainerWidth(element.getBoundingClientRect().width)
        update()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(update)
        observer.observe(element)
        return () => observer.disconnect()
    }, [])
    const alive = React.useRef(true)
    React.useEffect(() => {
        alive.current = true
        return () => {
            alive.current = false
        }
    }, [])
    const tree = useWorkspaceFileTree(client, scope, revision + version, t('workbench.files.failed'))
    const files = tree.directories[path]?.files ?? []
    const loading = tree.directories['']?.loading
    const currentPath = selected?.filePath ?? path
    const kind = selected ? previewKind(selected) : null
    const canCopyContent = previewText !== null && previewText.filePath === selected?.filePath
    React.useEffect(() => {
        setCopied(null)
        setCopyError('')
    }, [currentPath])
    React.useEffect(() => {
        if (!copied) return
        const timer = setTimeout(() => setCopied(null), 2000)
        return () => clearTimeout(timer)
    }, [copied])
    const itemButton =
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--chat-item-radius,var(--radius))] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40'
    function refresh() {
        bumpVersion()
    }
    async function copy(text: string, target: 'path' | 'content') {
        setCopied(null)
        setCopyError('')
        try {
            await copyText(text)
            if (alive.current) setCopied(target)
        } catch {
            if (alive.current) setCopyError(t('workbench.files.copyFailed'))
        }
    }
    const copyPath = () => void copy(currentPath || '/', 'path')
    function select(file: XpertWorkspaceFile) {
        if (isFolder(file)) {
            setSelected(null)
            setPath(file.filePath)
            setSource(false)
            setSidebar(true)
            onPreview?.(null)
            return
        }
        setSelected(file)
        setPath(file.filePath.split('/').slice(0, -1).join('/'))
        setSource(false)
        onPreview?.(file)
        const width = container.current?.getBoundingClientRect().width ?? 0
        if (width > 0 && width <= 600) setSidebar(false)
    }
    async function run(action: () => Promise<void>, refreshAfter = true) {
        setBusy(true)
        setError('')
        try {
            await action()
            if (alive.current && refreshAfter) refresh()
        } catch (error) {
            if (alive.current) setError(error instanceof Error ? error.message : t('workbench.files.failed'))
        } finally {
            if (alive.current) setBusy(false)
        }
    }
    const download = () =>
        void run(async () => {
            const target = selected ?? (path ? { filePath: path, hasChildren: true } : null)
            if (target)
                downloadBlob(
                    await client.workbench.downloadFile(scope, target.filePath),
                    fileName(target.filePath) + (isFolder(target) ? '.zip' : '')
                )
        }, false)
    return (
        <div ref={container} className="workspace-files flex h-full min-h-0 flex-col bg-background text-foreground">
            <header className="flex h-12 shrink-0 items-center gap-1.5 border-b px-3">
                <div className="flex min-w-0 flex-1 items-center gap-1">
                    <WorkspaceFileBreadcrumbs
                        path={currentPath}
                        isFile={!!selected}
                        tree={tree}
                        onSelect={(file) => {
                            setQuery('')
                            select(file)
                        }}
                    />
                    <button
                        type="button"
                        className={itemButton}
                        aria-label={t('workbench.files.copyPath')}
                        title={t('workbench.files.copyPath')}
                        onClick={copyPath}
                    >
                        {copied === 'path' ? <Check size={16} /> : <Copy size={16} />}
                    </button>
                    {copied && (
                        <span role="status" className="shrink-0 text-xs text-muted-foreground">
                            {t('workbench.files.copied')}
                        </span>
                    )}
                </div>
                {(kind === 'markdown' || kind === 'html') && (
                    <button
                        className="shrink-0 rounded-[var(--chat-item-radius,var(--radius))] px-2 py-1.5 text-xs font-medium hover:bg-muted"
                        onClick={() => setSource((value) => !value)}
                    >
                        {t(source ? 'workbench.files.preview' : 'workbench.files.viewSource')}
                    </button>
                )}
                <button
                    className={`${itemButton} ${sidebar ? 'bg-muted/60' : ''}`}
                    aria-label={t('workbench.files.toggleTree')}
                    title={t('workbench.files.toggleTree')}
                    aria-expanded={sidebar}
                    onClick={() => setSidebar((value) => !value)}
                >
                    <Folders size={18} />
                </button>
                {selected && client.permissions.can('file.read') && (
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onOpen(selected)}
                        title={t('workbench.files.openEditor')}
                    >
                        <Pencil size={14} />
                        <span className="workspace-files-edit-label">{t('workbench.files.openEditor')}</span>
                    </Button>
                )}
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button
                            className={itemButton}
                            disabled={busy}
                            aria-label={t('workbench.files.actions')}
                            title={t('workbench.files.actions')}
                        >
                            <MoreHorizontal size={18} />
                        </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48 rounded-[var(--chat-item-radius,var(--radius))]">
                        <DropdownMenuItem onSelect={copyPath}>
                            <Copy />
                            {t('workbench.files.copyPath')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            disabled={!canCopyContent}
                            onSelect={() => {
                                if (canCopyContent && previewText) void copy(previewText.text, 'content')
                            }}
                        >
                            <Copy />
                            {t('workbench.files.copy')}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={refresh} disabled={loading}>
                            <RefreshCw />
                            {t('workbench.files.refresh')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            disabled={!client.permissions.can('file.update')}
                            title={
                                client.permissions.can('file.update') ? undefined : t('workbench.files.readOnlyHint')
                            }
                            className="data-[disabled]:pointer-events-auto data-[disabled]:cursor-not-allowed"
                            onSelect={() => {
                                setName('')
                                setCreate(true)
                            }}
                        >
                            <FilePlus2 />
                            {t('workbench.files.newFile')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            disabled={!client.permissions.can('file.upload')}
                            title={
                                client.permissions.can('file.upload') ? undefined : t('workbench.files.readOnlyHint')
                            }
                            className="data-[disabled]:pointer-events-auto data-[disabled]:cursor-not-allowed"
                            onSelect={() => input.current?.click()}
                        >
                            <Upload />
                            {t('workbench.files.upload')}
                        </DropdownMenuItem>
                        {(selected || path) && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={download}>
                                    <Download />
                                    {t('workbench.files.download')}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    disabled={!client.permissions.can('file.delete')}
                                    title={
                                        client.permissions.can('file.delete')
                                            ? undefined
                                            : t('workbench.files.readOnlyHint')
                                    }
                                    className="data-[disabled]:pointer-events-auto data-[disabled]:cursor-not-allowed"
                                    variant="destructive"
                                    onSelect={() => setDeleting(selected ?? { filePath: path, hasChildren: true })}
                                >
                                    <Trash2 />
                                    {t('workbench.files.delete')}
                                </DropdownMenuItem>
                            </>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>
                <input
                    ref={input}
                    aria-label={t('workbench.files.upload')}
                    type="file"
                    multiple
                    hidden
                    onChange={(event) => {
                        const uploads = Array.from(event.target.files ?? [])
                        event.target.value = ''
                        void run(async () => {
                            for (const file of uploads) await client.workbench.uploadFile(scope, path, file, file.name)
                        })
                    }}
                />
            </header>
            {copyError && (
                <p role="alert" className="border-b px-4 py-2 text-sm text-destructive">
                    {copyError}
                </p>
            )}
            {error && (
                <p role="alert" className="border-b px-4 py-2 text-sm text-destructive">
                    {error}
                </p>
            )}
            {busy && (
                <p role="status" className="px-4 py-1 text-xs text-muted-foreground">
                    {t('workbench.loading')}
                </p>
            )}
            <div className="relative flex min-h-0 flex-1">
                <section aria-label={t('workbench.files.preview')} className="min-h-0 min-w-0 flex-1 overflow-hidden">
                    <WorkspaceFilePreview
                        key={selected?.filePath ?? 'empty'}
                        client={client}
                        scope={scope}
                        file={selected}
                        source={source}
                        revision={revision + version}
                        onTextContent={setPreviewText}
                    />
                </section>
                {sidebar && (
                    <>
                        <button
                            className="workspace-files-backdrop"
                            aria-label={t('workbench.files.hideTree')}
                            onClick={() => setSidebar(false)}
                        />
                        <ResizableFileSidebar
                            label={t('workbench.files.resizeTree')}
                            className="workspace-files-sidebar"
                            contentClassName="flex flex-col"
                            containerWidth={containerWidth}
                            width={clampFileSidebarWidth(sidebarWidth, containerWidth)}
                            onWidthChange={setSidebarWidth}
                        >
                            <aside
                                data-file-browser
                                className="flex min-h-0 flex-1 flex-col bg-background"
                                aria-label={t('workbench.files.tree')}
                            >
                                <WorkspaceFileSearch
                                    query={query}
                                    onQueryChange={setQuery}
                                    tree={tree}
                                    onLocate={select}
                                />
                                <WorkspaceFileTree
                                    directories={tree.directories}
                                    expanded={tree.expanded}
                                    query={query}
                                    selectedPath={selected?.filePath ?? path}
                                    onRetry={tree.load}
                                    onToggle={(folder) => {
                                        tree.toggle(folder)
                                        if (!selected) setPath(folder)
                                    }}
                                    onSelect={select}
                                />
                            </aside>
                        </ResizableFileSidebar>
                    </>
                )}
            </div>
            <AlertDialog
                open={create}
                onOpenChange={(next) => {
                    if (!busy) setCreate(next)
                }}
            >
                <AlertDialogContent>
                    <AlertDialogTitle>{t('workbench.files.newFile')}</AlertDialogTitle>
                    <AlertDialogDescription>{t('workbench.files.createHint')}</AlertDialogDescription>
                    <Input
                        aria-label={t('workbench.files.name')}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                    />
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={busy}>{t('workbench.files.cancel')}</AlertDialogCancel>
                        <Button
                            disabled={
                                busy ||
                                !validRelativePath(name) ||
                                files.some((file) => file.filePath === [path, name].filter(Boolean).join('/'))
                            }
                            onClick={() =>
                                void run(async () => {
                                    const filePath = [path, name].filter(Boolean).join('/')
                                    let parent = path
                                    let siblings = normalizeWorkspaceFiles(
                                        await client.workbench.listFiles(scope, parent),
                                        parent
                                    )
                                    for (const directory of name.split('/').slice(0, -1)) {
                                        parent = [parent, directory].filter(Boolean).join('/')
                                        const existing = siblings.find((item) => item.filePath === parent)
                                        if (!existing) {
                                            siblings = []
                                            break
                                        }
                                        if (!isFolder(existing)) throw new Error(t('workbench.files.pathExists'))
                                        siblings = normalizeWorkspaceFiles(
                                            await client.workbench.listFiles(scope, parent),
                                            parent
                                        )
                                    }
                                    if (siblings.some((item) => item.filePath === filePath)) {
                                        throw new Error(t('workbench.files.pathExists'))
                                    }
                                    const separator = filePath.lastIndexOf('/')
                                    const created = await client.workbench.uploadFile(
                                        scope,
                                        separator < 0 ? '' : filePath.slice(0, separator),
                                        new Blob([''], { type: 'text/plain' }),
                                        filePath.slice(separator + 1)
                                    )
                                    if (alive.current) {
                                        setCreate(false)
                                        onOpen({ ...created, filePath })
                                    }
                                })
                            }
                        >
                            {t('workbench.files.create')}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <AlertDialog
                open={!!deleting}
                onOpenChange={(next) => {
                    if (!next && !busy) setDeleting(null)
                }}
            >
                <AlertDialogContent>
                    <AlertDialogTitle>{t('workbench.files.deleteTitle')}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {t('workbench.files.deleteDescription')} {deleting?.filePath}
                    </AlertDialogDescription>
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={busy}>{t('workbench.files.cancel')}</AlertDialogCancel>
                        <Button
                            variant="destructive"
                            disabled={busy}
                            onClick={() =>
                                void run(async () => {
                                    if (deleting) await client.workbench.deleteFile(scope, deleting.filePath)
                                    if (alive.current) {
                                        setDeleting(null)
                                        setSelected(null)
                                        onPreview?.(null)
                                        setPath('')
                                    }
                                })
                            }
                        >
                            {t('workbench.files.delete')}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
