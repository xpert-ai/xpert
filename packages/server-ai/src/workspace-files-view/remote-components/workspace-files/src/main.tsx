import { createRoot } from 'react-dom/client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    applyRemoteComponentTheme,
    Button,
    AlertDialog,
    AlertDialogContent,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel
} from '@xpert-ai/shadcn-ui'
import { ArrowLeft } from '@/icons/hugeicons'
import { z } from 'zod'
import { connect, request } from '@xpert-ai/plugin-sdk/remote-component'
import { filesDescriptorSchema, type FilesDescriptor, type WorkspaceFile } from '../../../model'
import { WorkspaceFiles } from './WorkspaceFiles'
import { WorkspaceFileEditor } from './WorkspaceFileEditor'
import { createFilesClient, type FileEditorHandle } from './client'
import { isOfficeFile } from './workspace-file-utils'
import { configureFilesDebug, filesDebug } from './debug'
import { FilesLocale, useFilesTranslation } from './i18n'

function FilesSession({ descriptor }: { descriptor: FilesDescriptor }) {
    const { t } = useFilesTranslation()
    const client = useMemo(() => createFilesClient(descriptor), [descriptor])
    const [file, setFile] = useState<WorkspaceFile | null>(null)
    const [revision, setRevision] = useState(0)
    const [confirm, setConfirm] = useState(false)
    const [openError, setOpenError] = useState('')
    const openFile = async (next: WorkspaceFile) => {
        setOpenError('')
        if (!isOfficeFile(next)) {
            setFile(next)
            return
        }
        try {
            const result = z.object({ success: z.boolean() }).parse(
                await request('invokeClientCommand', {
                    commandKey: 'workspace.files.editor.open',
                    payload: { path: next.filePath }
                })
            )
            if (!result.success) throw new Error(t('workbench.files.pluginRequired'))
        } catch {
            setOpenError(t('workbench.files.pluginRequired'))
        }
    }
    const editor = useRef<FileEditorHandle | null>(null)
    const register = useCallback((_key: string, handle: FileEditorHandle | null) => {
        editor.current = handle
    }, [])
    const saved = useCallback(() => setRevision((value) => value + 1), [])
    return (
        <main className="relative flex h-full min-h-0 flex-col">
            {openError && (
                <p role="alert" className="border-b px-4 py-2 text-sm text-destructive">
                    {openError}
                </p>
            )}
            {!client.permissions.can('file.update') && (
                <p role="status" className="border-b px-4 py-2 text-xs text-muted-foreground">
                    {t('workbench.files.readOnly')}
                </p>
            )}
            <div className={`min-h-0 flex-1 ${file ? 'hidden' : ''}`}>
                <WorkspaceFiles
                    client={client}
                    scope={descriptor}
                    revision={revision}
                    onOpen={(next) => void openFile(next)}
                />
            </div>
            {file && (
                <section className="flex min-h-0 flex-1 flex-col">
                    <div className="border-b px-3 py-2">
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                                if (editor.current?.dirty) setConfirm(true)
                                else setFile(null)
                            }}
                        >
                            <ArrowLeft size={16} />
                            {t('workbench.files.back')}
                        </Button>
                    </div>
                    <WorkspaceFileEditor
                        key={file.filePath}
                        client={client}
                        scope={descriptor}
                        file={file}
                        tabKey={file.filePath}
                        register={register}
                        onSaved={saved}
                    />
                </section>
            )}
            <AlertDialog open={confirm} onOpenChange={setConfirm}>
                <AlertDialogContent>
                    <AlertDialogTitle>{t('workbench.files.unsavedLabel')}</AlertDialogTitle>
                    <AlertDialogDescription>{t('workbench.files.discardHint')}</AlertDialogDescription>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('workbench.files.cancel')}</AlertDialogCancel>
                        <Button
                            variant="destructive"
                            onClick={() => {
                                setConfirm(false)
                                setFile(null)
                            }}
                        >
                            {t('workbench.files.discard')}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </main>
    )
}
function BoundFiles() {
    const { t } = useFilesTranslation()
    const [descriptor, setDescriptor] = useState<FilesDescriptor | null>(null)
    const [error, setError] = useState('')
    const [attempt, setAttempt] = useState(0)
    useEffect(() => {
        let active = true
        setError('')
        void request('requestData')
            .then((value) => {
                const { item } = z.object({ item: filesDescriptorSchema }).parse(value)
                if (active) {
                    setDescriptor(item)
                    filesDebug('loaded')
                }
            })
            .catch((error) => {
                if (active) setError(error instanceof Error ? error.message : t('workbench.files.failed'))
            })
        return () => {
            active = false
        }
    }, [attempt])
    if (error)
        return (
            <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-sm">
                <p className="text-destructive">{error}</p>
                <Button onClick={() => setAttempt((value) => value + 1)}>{t('workbench.files.retry')}</Button>
            </div>
        )
    return descriptor ? (
        <FilesSession key={descriptor.key} descriptor={descriptor} />
    ) : (
        <p role="status" className="p-6 text-sm text-muted-foreground">
            {t('workbench.files.loading')}
        </p>
    )
}
function App() {
    const [locale, setLocale] = useState('en-US')
    const [generation, setGeneration] = useState(0)
    useEffect(
        () =>
            connect(
                (init, changed) => {
                    configureFilesDebug(init.debug?.enabled === true)
                    applyRemoteComponentTheme(init.locale, init.theme)
                    setLocale(init.locale)
                    if (changed) {
                        filesDebug('connected')
                        setGeneration((value) => value + 1)
                    }
                },
                () => {
                    filesDebug('context-cleared')
                    setGeneration(0)
                }
            ),
        []
    )
    return (
        <FilesLocale.Provider value={locale}>{generation > 0 && <BoundFiles key={generation} />}</FilesLocale.Provider>
    )
}
createRoot(document.getElementById('root')!).render(<App />)
