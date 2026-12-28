import { useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { connect, request } from '@xpert-ai/plugin-sdk/remote-component'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    Badge,
    Button,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    Input,
    Label,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Separator,
    Skeleton,
    Textarea,
    applyRemoteComponentTheme
} from '@xpert-ai/shadcn-ui'
import { Check, Database, Lock, Pencil, Plus, RefreshCw, Server, Trash2 } from '@/icons/hugeicons'
import { createRoot } from 'react-dom/client'
import { useText, type EnvironmentText } from './i18n'

const variable = z.object({
    name: z.string(),
    type: z.enum(['default', 'secret']),
    value: z.string().optional(),
    hasValue: z.boolean()
})
const environment = z.object({
    id: z.string(),
    name: z.string(),
    isDefault: z.boolean(),
    variables: z.array(variable)
})
const dataSchema = z.object({
    workspaceId: z.string(),
    selectedEnvironmentId: z.string().nullable(),
    environments: z.array(environment)
})
const actionResponse = z.object({
    success: z.boolean(),
    failure: z.object({ code: z.string() }).optional(),
    data: z.unknown().optional()
})
type Environment = z.infer<typeof environment>
type Variable = z.infer<typeof variable>

async function readData() {
    const raw = await request('requestData', { query: { parameters: {} } })
    return dataSchema.parse(z.object({ item: z.unknown() }).parse(raw).item)
}

async function runAction(actionKey: string, input: object) {
    const raw = await request('executeAction', { actionKey, input })
    const result = actionResponse.parse(raw)
    if (!result.success) throw new Error(result.failure?.code ?? 'failed')
    return result.data
}

function EnvironmentEditor({
    draft,
    onChange,
    onSave,
    onCancel,
    busy,
    t
}: {
    draft: Variable
    onChange: (next: Variable) => void
    onSave: () => void
    onCancel: () => void
    busy: boolean
    t: EnvironmentText
}) {
    const hasExistingSecret = draft.type === 'secret' && draft.hasValue
    return (
        <DialogContent className="sm:max-w-lg">
            <DialogHeader>
                <DialogTitle>{t('editor.title')}</DialogTitle>
                <DialogDescription>{t('editor.description')}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-2">
                <div className="grid gap-2">
                    <Label htmlFor="environment-variable-name">{t('editor.name')}</Label>
                    <Input
                        id="environment-variable-name"
                        value={draft.name}
                        onChange={(event) => onChange({ ...draft, name: event.target.value })}
                        autoFocus
                    />
                </div>
                <div className="grid gap-2">
                    <Label htmlFor="environment-variable-type">{t('editor.type')}</Label>
                    <Select
                        value={draft.type}
                        onValueChange={(value) =>
                            onChange({
                                ...draft,
                                type: value === 'secret' ? 'secret' : 'default',
                                value: value === 'secret' ? undefined : draft.value,
                                hasValue: value === 'secret' ? draft.hasValue : Boolean(draft.value)
                            })
                        }
                    >
                        <SelectTrigger id="environment-variable-type">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="default">{t('editor.defaultType')}</SelectItem>
                            <SelectItem value="secret">{t('editor.secretType')}</SelectItem>
                        </SelectContent>
                    </Select>
                </div>
                <div className="grid gap-2">
                    <Label htmlFor="environment-variable-value">{t('editor.value')}</Label>
                    {draft.type === 'secret' ? (
                        <Input
                            id="environment-variable-value"
                            type="password"
                            value={draft.value ?? ''}
                            placeholder={hasExistingSecret ? t('editor.keepSecret') : t('editor.enterSecret')}
                            onChange={(event) =>
                                onChange({
                                    ...draft,
                                    value: event.target.value || undefined,
                                    hasValue: Boolean(event.target.value) || draft.hasValue
                                })
                            }
                        />
                    ) : (
                        <Textarea
                            id="environment-variable-value"
                            value={draft.value ?? ''}
                            onChange={(event) => onChange({ ...draft, value: event.target.value, hasValue: true })}
                            rows={3}
                        />
                    )}
                </div>
            </div>
            <DialogFooter>
                <Button variant="outline" onClick={onCancel} disabled={busy}>
                    {t('cancel')}
                </Button>
                <Button onClick={onSave} disabled={busy || !draft.name.trim()}>
                    {t('editor.save')}
                </Button>
            </DialogFooter>
        </DialogContent>
    )
}

function App({ locale }: { locale: string }) {
    const t = useText(locale)
    const [data, setData] = useState<z.infer<typeof dataSchema>>()
    const [selectedId, setSelectedId] = useState<string>()
    const [loading, setLoading] = useState(true)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [refreshKey, setRefreshKey] = useState(0)
    const [createOpen, setCreateOpen] = useState(false)
    const [createName, setCreateName] = useState('')
    const [variableOpen, setVariableOpen] = useState(false)
    const [variableIndex, setVariableIndex] = useState<number>()
    const [variableDraft, setVariableDraft] = useState<Variable>({
        name: '',
        type: 'default',
        value: '',
        hasValue: false
    })
    const [deleteTarget, setDeleteTarget] = useState<Environment>()

    const load = async () => {
        setLoading(true)
        setError('')
        try {
            const next = await readData()
            setData(next)
            setSelectedId((current) => current ?? next.selectedEnvironmentId ?? next.environments[0]?.id)
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : t('failed'))
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        void load()
    }, [refreshKey])

    const selected = useMemo(
        () => data?.environments.find((item) => item.id === selectedId) ?? data?.environments[0],
        [data, selectedId]
    )

    const run = async (actionKey: string, input: object, success: string) => {
        setBusy(true)
        setError('')
        setNotice('')
        try {
            await runAction(actionKey, input)
            setNotice(success)
            setRefreshKey((value) => value + 1)
            return true
        } catch (reason) {
            const code = reason instanceof Error ? reason.message : 'failed'
            setError(
                code === 'environment-name-exists'
                    ? t('error.environmentNameExists')
                    : code === 'environment-in-use'
                      ? t('error.environmentInUse')
                      : t('error.operationFailed')
            )
            return false
        } finally {
            setBusy(false)
        }
    }

    const openVariable = (index?: number) => {
        const current = index === undefined ? undefined : selected?.variables[index]
        setVariableIndex(index)
        setVariableDraft(
            current
                ? { ...current, value: current.type === 'default' ? (current.value ?? '') : undefined }
                : { name: '', type: 'default', value: '', hasValue: false }
        )
        setVariableOpen(true)
    }

    const saveVariable = () => {
        if (!selected || !variableDraft.name.trim()) return
        const duplicate = selected.variables.some(
            (item, index) => item.name.trim() === variableDraft.name.trim() && index !== variableIndex
        )
        if (duplicate) {
            setError(t('error.variableNameExists'))
            return
        }
        const variables = [...selected.variables]
        variables[variableIndex ?? variables.length] = {
            ...variableDraft,
            name: variableDraft.name.trim(),
            ...(variableDraft.type === 'secret' ? { value: undefined } : { value: variableDraft.value ?? '' })
        }
        setData((current) =>
            current
                ? {
                      ...current,
                      environments: current.environments.map((item) =>
                          item.id === selected.id ? { ...item, variables } : item
                      )
                  }
                : current
        )
        setVariableOpen(false)
    }

    const removeVariable = (index: number) => {
        if (!selected) return
        setData((current) =>
            current
                ? {
                      ...current,
                      environments: current.environments.map((item) =>
                          item.id === selected.id
                              ? { ...item, variables: item.variables.filter((_, itemIndex) => itemIndex !== index) }
                              : item
                      )
                  }
                : current
        )
    }

    const saveEnvironment = async () => {
        if (!selected) return
        await run(
            'save',
            {
                id: selected.id,
                name: selected.name,
                variables: selected.variables.map(({ name, type, value }) => ({
                    name,
                    type,
                    ...(value !== undefined ? { value } : {})
                }))
            },
            t('notice.environmentSaved')
        )
    }

    if (loading && !data) {
        return (
            <main className="grid h-full min-h-0 gap-4 p-4 md:grid-cols-[17rem_minmax(0,1fr)]">
                <Skeleton className="h-full min-h-48 rounded-xl" />
                <Skeleton className="h-full min-h-96 rounded-xl" />
            </main>
        )
    }

    return (
        <main className="flex h-full min-h-0 flex-col gap-4 p-4 text-sm md:p-6">
            <header className="flex shrink-0 items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                    <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-info/10 text-info">
                        <Server className="size-6" />
                    </span>
                    <div className="min-w-0">
                        <h1 className="text-xl font-semibold tracking-tight">{t('page.title')}</h1>
                        <p className="mt-1 text-muted-foreground">{t('page.description')}</p>
                    </div>
                </div>
                <Button variant="ghost" size="icon" onClick={() => setRefreshKey((value) => value + 1)} disabled={busy}>
                    <RefreshCw className={loading ? 'animate-spin' : ''} />
                </Button>
            </header>

            {(error || notice) && (
                <div
                    className={
                        error
                            ? 'rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive'
                            : 'rounded-lg border border-success/30 bg-success/5 px-3 py-2 text-sm text-success'
                    }
                    role={error ? 'alert' : 'status'}
                >
                    {error || notice}
                </div>
            )}

            <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[17rem_minmax(0,1fr)]">
                <Card className="min-h-0 overflow-hidden">
                    <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 px-4 py-3">
                        <div>
                            <CardTitle className="text-sm">{t('list.title')}</CardTitle>
                            <CardDescription className="mt-1 text-xs">{t('list.workspace')}</CardDescription>
                        </div>
                        <Button variant="ghost" size="icon" onClick={() => setCreateOpen(true)} disabled={busy}>
                            <Plus />
                        </Button>
                    </CardHeader>
                    <Separator />
                    <CardContent className="min-h-0 space-y-1 overflow-y-auto p-2">
                        {!data?.environments.length ? (
                            <div className="grid gap-3 px-3 py-8 text-center text-muted-foreground">
                                <Database className="mx-auto size-7" />
                                <p>{t('list.empty')}</p>
                                <Button size="sm" onClick={() => setCreateOpen(true)}>
                                    <Plus /> {t('list.create')}
                                </Button>
                            </div>
                        ) : (
                            data.environments.map((item) => (
                                <Button
                                    key={item.id}
                                    variant={item.id === selected?.id ? 'secondary' : 'ghost'}
                                    className="h-auto w-full justify-start gap-2 px-3 py-2.5 text-left"
                                    onClick={() => setSelectedId(item.id)}
                                >
                                    <Database className="size-4 shrink-0 text-muted-foreground" />
                                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                                    {item.isDefault && (
                                        <Badge variant="outline" className="shrink-0 text-[10px]">
                                            {t('environment.defaultShort')}
                                        </Badge>
                                    )}
                                </Button>
                            ))
                        )}
                    </CardContent>
                </Card>

                <Card className="min-h-0 overflow-hidden">
                    {selected ? (
                        <>
                            <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 px-4 py-4 md:px-6">
                                <div className="min-w-0">
                                    <CardTitle className="flex items-center gap-2 text-base">
                                        <Input
                                            aria-label={t('environment.name')}
                                            value={selected.name}
                                            onChange={(event) =>
                                                setData((current) =>
                                                    current
                                                        ? {
                                                              ...current,
                                                              environments: current.environments.map((item) =>
                                                                  item.id === selected.id
                                                                      ? { ...item, name: event.target.value }
                                                                      : item
                                                              )
                                                          }
                                                        : current
                                                )
                                            }
                                            className="h-9 max-w-64 border-transparent px-2 text-base font-semibold shadow-none focus-visible:border-input"
                                        />
                                        {selected.isDefault && (
                                            <Badge variant="secondary">{t('environment.defaultBadge')}</Badge>
                                        )}
                                    </CardTitle>
                                    <CardDescription className="mt-1">{t('environment.sharedHint')}</CardDescription>
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                    {!selected.isDefault && (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            disabled={busy}
                                            onClick={() =>
                                                void run(
                                                    'setDefault',
                                                    { id: selected.id },
                                                    t('environment.defaultUpdated')
                                                )
                                            }
                                        >
                                            <Check /> {t('environment.setDefault')}
                                        </Button>
                                    )}
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="text-destructive hover:text-destructive"
                                        disabled={busy}
                                        onClick={() => setDeleteTarget(selected)}
                                    >
                                        <Trash2 />
                                    </Button>
                                </div>
                            </CardHeader>
                            <Separator />
                            <CardContent className="min-h-0 overflow-y-auto p-4 md:p-6">
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <h2 className="font-medium">{t('variables.title')}</h2>
                                        <p className="mt-1 text-xs text-muted-foreground">
                                            {t('variables.secretHint')}
                                        </p>
                                    </div>
                                    <Button variant="outline" size="sm" onClick={() => openVariable()} disabled={busy}>
                                        <Plus /> {t('variables.add')}
                                    </Button>
                                </div>
                                <div className="mt-4 overflow-hidden rounded-lg border">
                                    {selected.variables.length ? (
                                        <div className="divide-y">
                                            {selected.variables.map((item, index) => (
                                                <div
                                                    key={`${item.name}-${index}`}
                                                    className="flex items-center gap-3 px-3 py-3"
                                                >
                                                    <div className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                                                        {item.type === 'secret' ? (
                                                            <Lock className="size-4" />
                                                        ) : (
                                                            <Database className="size-4" />
                                                        )}
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="truncate font-medium">{item.name}</span>
                                                            <Badge variant="outline" className="text-[10px]">
                                                                {item.type === 'secret'
                                                                    ? t('variables.secret')
                                                                    : t('variables.default')}
                                                            </Badge>
                                                        </div>
                                                        <p className="mt-1 truncate text-xs text-muted-foreground">
                                                            {item.type === 'secret'
                                                                ? item.hasValue
                                                                    ? '••••••••'
                                                                    : t('variables.notSet')
                                                                : item.value || t('variables.emptyValue')}
                                                        </p>
                                                    </div>
                                                    <div className="flex shrink-0 items-center gap-1">
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            onClick={() => openVariable(index)}
                                                            disabled={busy}
                                                        >
                                                            <Pencil />
                                                        </Button>
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="text-destructive hover:text-destructive"
                                                            onClick={() => removeVariable(index)}
                                                            disabled={busy}
                                                        >
                                                            <Trash2 />
                                                        </Button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="grid gap-2 px-4 py-10 text-center text-muted-foreground">
                                            <Database className="mx-auto size-7" />
                                            <p>{t('variables.empty')}</p>
                                        </div>
                                    )}
                                </div>
                                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                                    <p className="text-xs text-muted-foreground">{t('variables.saveHint')}</p>
                                    <Button
                                        onClick={() => void saveEnvironment()}
                                        disabled={busy || !selected.name.trim()}
                                    >
                                        {busy ? <RefreshCw className="animate-spin" /> : <Check />}
                                        {t('variables.save')}
                                    </Button>
                                </div>
                            </CardContent>
                        </>
                    ) : (
                        <div className="grid h-full place-items-center p-8 text-muted-foreground">
                            {t('environment.select')}
                        </div>
                    )}
                </Card>
            </div>

            <Dialog open={createOpen} onOpenChange={setCreateOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>{t('create.title')}</DialogTitle>
                        <DialogDescription>{t('create.description')}</DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-2 py-2">
                        <Label htmlFor="environment-name">{t('environment.name')}</Label>
                        <Input
                            id="environment-name"
                            value={createName}
                            onChange={(event) => setCreateName(event.target.value)}
                            autoFocus
                        />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={busy}>
                            {t('cancel')}
                        </Button>
                        <Button
                            disabled={busy || !createName.trim()}
                            onClick={() =>
                                void (async () => {
                                    const created = await run(
                                        'create',
                                        { name: createName.trim() },
                                        t('notice.environmentCreated')
                                    )
                                    if (created) {
                                        setCreateName('')
                                        setCreateOpen(false)
                                    }
                                })()
                            }
                        >
                            {t('create.submit')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={variableOpen} onOpenChange={setVariableOpen}>
                {variableOpen && (
                    <EnvironmentEditor
                        draft={variableDraft}
                        onChange={setVariableDraft}
                        onSave={saveVariable}
                        onCancel={() => setVariableOpen(false)}
                        busy={busy}
                        t={t}
                    />
                )}
            </Dialog>

            <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(undefined)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('delete.title')}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('delete.description', { name: deleteTarget?.name ?? '' })}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={busy}>{t('cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            disabled={busy}
                            onClick={(event) => {
                                event.preventDefault()
                                if (!deleteTarget) return
                                void (async () => {
                                    const deleted = await run(
                                        'delete',
                                        { id: deleteTarget.id },
                                        t('notice.environmentDeleted')
                                    )
                                    if (deleted) setDeleteTarget(undefined)
                                })()
                            }}
                        >
                            {t('delete.submit')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </main>
    )
}

function Root() {
    const [locale, setLocale] = useState('en-US')
    const [scope, setScope] = useState(0)
    useEffect(() => {
        return connect(
            ({ locale, theme }, newScope) => {
                applyRemoteComponentTheme(locale, theme)
                setLocale(locale)
                if (newScope) setScope((value) => value + 1)
            },
            () => setScope((value) => value + 1)
        )
    }, [])
    return scope ? <App key={scope} locale={locale} /> : null
}

createRoot(document.getElementById('root')!).render(<Root />)
