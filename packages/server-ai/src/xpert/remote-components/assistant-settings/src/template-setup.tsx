import { useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import {
    Accordion,
    AccordionContent,
    AccordionItem,
    AccordionTrigger,
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
    Badge,
    Button,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    Input
} from '@xpert-ai/shadcn-ui'
import {
    Check,
    Download,
    GitMerge,
    RefreshCw,
    RotateCcw,
    Save,
    SlidersHorizontal,
    TriangleAlert
} from '@/icons/hugeicons'
import { action } from './model'
import { useText } from './i18n'
import { Choice, Field, Group, Hint, Pending, Text, useData } from './ui'

const setup = z.object({
    assistantId: z.string(),
    currentTemplate: z
        .object({
            catalogId: z.string(),
            key: z.string(),
            source: z.string().nullish(),
            provider: z.string().nullish(),
            version: z.string().nullish()
        })
        .nullish(),
    state: z.object({
        revision: z.number().int().nonnegative(),
        preferences: z.record(z.string()),
        completedAt: z.string().optional(),
        firstResult: z.string().optional(),
        connectors: z.record(z.unknown())
    }),
    onboarding: z
        .object({
            completionCriteria: z.string(),
            preferences: z.array(z.string())
        })
        .optional(),
    connectors: z.array(
        z.object({
            key: z.string(),
            provider: z.string(),
            required: z.boolean(),
            purpose: z.string(),
            status: z.string(),
            options: z.array(z.object({ bindingId: z.string(), label: z.string(), status: z.string() }))
        })
    ),
    routines: z.array(
        z.object({
            key: z.string(),
            supported: z.boolean(),
            output: z.string(),
            enabled: z.boolean(),
            expression: z.string(),
            timeZone: z.string().optional(),
            nextRunAt: z.string().optional()
        })
    )
})

const sources = z.array(z.object({ id: z.string(), title: z.string(), source: z.string().optional() }))
const upgrade = z.object({
    previousTemplateId: z.string().optional(),
    revision: z.string(),
    sourceHash: z.string(),
    templateId: z.string(),
    version: z.string(),
    releaseNotes: z.string(),
    baselineAvailable: z.boolean(),
    blocked: z.array(z.string()),
    changes: z.array(z.object({ section: z.string(), conflict: z.boolean(), before: z.string(), after: z.string() })),
    operation: z
        .object({
            id: z.string(),
            state: z.string(),
            canResume: z.boolean(),
            canRollback: z.boolean()
        })
        .optional()
})

type Upgrade = z.output<typeof upgrade>
type Translate = ReturnType<typeof useText>['t']

function sourceLabel(source: string | null | undefined, t: Translate) {
    switch (source) {
        case 'builtin':
            return t('templateOriginBuiltin')
        case 'plugin':
            return t('templateOriginPlugin')
        case 'agent-plugin':
            return t('templateOriginAgentPlugin')
        case 'shared':
            return t('templateOriginShared')
        default:
            return source || t('templateNotRecorded')
    }
}

const statusKeys = {
    ready: 'templateStatus.ready',
    skipped: 'templateStatus.skipped',
    requires_auth: 'templateStatus.requires_auth',
    expired: 'templateStatus.expired',
    unavailable: 'templateStatus.unavailable'
} as const

function statusLabel(status: string, t: Translate) {
    const key = statusKeys[status as keyof typeof statusKeys]
    return key ? t(key) : status
}

export function TemplateSetup() {
    const { t } = useText()
    const setupState = useData('templateSetup', setup)
    const sourcesState = useData('templateSources', sources)
    const [preferences, setPreferences] = useState<Record<string, string>>({})
    const [advanced, setAdvanced] = useState(false)
    const [targetTemplateId, setTargetTemplateId] = useState('')
    const [checked, setChecked] = useState(false)
    const [choices, setChoices] = useState<Record<string, 'keep' | 'replace'>>({})
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [message, setMessage] = useState('')
    const upgradeState = useData('templateUpgrade', upgrade, targetTemplateId ? { targetTemplateId } : {}, checked)
    const current = setupState.data
    const template = current?.currentTemplate
    const catalog = sourcesState.data ?? []
    const entry = catalog.find(({ id }) => id === template?.catalogId)
    const alternatives = catalog.filter(({ id }) => id !== template?.catalogId)
    const selectTemplate = (id: string, preview = false) => {
        setTargetTemplateId(id)
        setChecked(preview)
        setChoices({})
        setError('')
        setMessage('')
        if (preview && !id) setAdvanced(false)
        if (preview) upgradeState.retry()
    }
    const update = async (input: object, success: string) => {
        if (!current) return
        setBusy(true)
        setError('')
        setMessage('')
        try {
            await action('templateSetupUpdate', { revision: current.state.revision, ...input })
            setMessage(success)
            setupState.retry()
        } catch {
            setError(t('templateSaveFailed'))
        } finally {
            setBusy(false)
        }
    }
    useEffect(() => {
        if (current) setPreferences(current.state.preferences)
    }, [current])
    useEffect(() => {
        const value = upgradeState.data
        if (!value) return
        setChoices(
            Object.fromEntries(
                value.changes.filter((change) => !change.conflict).map((change) => [change.section, 'replace'])
            )
        )
    }, [upgradeState.data])
    const canApply = useMemo(() => {
        const value = upgradeState.data
        return (
            !!value &&
            !value.blocked.length &&
            !['draft', 'failed'].includes(value.operation?.state ?? '') &&
            value.changes.every((change) => !!choices[change.section])
        )
    }, [choices, upgradeState.data])
    const runUpgradeAction = async (name: string, input: object, success: string) => {
        setBusy(true)
        setError('')
        setMessage('')
        try {
            await action(name, input)
            setAdvanced(false)
            setTargetTemplateId('')
            setChecked(name !== 'templateSync')
            setMessage(success)
            upgradeState.retry()
            setupState.retry()
        } catch {
            setError(t('templateUpgradeFailed'))
        } finally {
            setBusy(false)
        }
    }
    const applyUpgrade = async () => {
        const value = upgradeState.data
        if (!value || !canApply) return
        await runUpgradeAction(
            'templateUpgradeApply',
            {
                revision: value.revision,
                sourceHash: value.sourceHash,
                ...(targetTemplateId && { targetTemplateId }),
                choices
            },
            t('templateUpgradeSaved')
        )
    }

    const review = checked && (
        <>
            {!upgradeState.data && <Pending state={upgradeState} />}
            {upgradeState.data && (
                <UpgradePreview
                    switching={!!targetTemplateId}
                    value={upgradeState.data}
                    choices={choices}
                    setChoices={setChoices}
                    busy={busy}
                />
            )}
            {upgradeState.data?.blocked.length ? (
                <p role="alert" className="flex items-start gap-2 text-destructive">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                    {upgradeState.data.blocked.join(', ')}
                </p>
            ) : null}
            {upgradeState.data && (
                <div className="flex flex-wrap gap-2">
                    {(!!upgradeState.data.changes.length || !!targetTemplateId) && (
                        <Button
                            className="h-auto min-h-8 max-w-full whitespace-normal py-1.5"
                            disabled={busy || !canApply}
                            onClick={() => void applyUpgrade()}
                        >
                            <Save />
                            {targetTemplateId ? t('templateApplySwitch') : t('templateApplyUpdate')}
                        </Button>
                    )}
                    {!targetTemplateId && upgradeState.data.operation?.canResume && (
                        <Button
                            disabled={busy}
                            onClick={() =>
                                void runUpgradeAction(
                                    'templateUpgradeResume',
                                    { operationId: upgradeState.data?.operation?.id },
                                    t('templateUpgradePublished')
                                )
                            }
                        >
                            {t('templatePublishUpdate')}
                        </Button>
                    )}
                    {!targetTemplateId && upgradeState.data.operation?.canRollback && (
                        <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                                void runUpgradeAction(
                                    'templateUpgradeRollback',
                                    { operationId: upgradeState.data?.operation?.id },
                                    t('templateUpgradeRolledBack')
                                )
                            }
                        >
                            <RotateCcw />
                            {t('templateRollback')}
                        </Button>
                    )}
                </div>
            )}
        </>
    )
    return (
        <div className="grid min-w-0 grid-cols-1 gap-6">
            <Group title={t('templateCurrentSource')} icon={GitMerge}>
                {!current && <Pending state={setupState} />}
                {!setupState.loading &&
                    (template === null ? (
                        <Hint>{t('templateUnlinked')}</Hint>
                    ) : (
                        <>
                            <CurrentTemplate
                                template={template}
                                title={entry?.title}
                                source={entry?.source}
                                disabled={busy || (upgradeState.loading && !targetTemplateId)}
                                onCheck={() => selectTemplate('', true)}
                            />
                            {!targetTemplateId && review}
                            <Accordion
                                type="single"
                                collapsible
                                value={advanced ? 'advanced' : ''}
                                onValueChange={(value) => {
                                    setAdvanced(!!value)
                                    if (!value && targetTemplateId) selectTemplate('')
                                }}
                            >
                                <AccordionItem value="advanced">
                                    <AccordionTrigger disabled={busy}>{t('templateAdvanced')}</AccordionTrigger>
                                    <AccordionContent className="grid h-auto grid-cols-1 gap-4">
                                        <div className="grid grid-cols-1 gap-2">
                                            <h4 className="font-semibold">{t('templateSwitch')}</h4>
                                            <p className="text-sm text-muted-foreground">{t('templateSwitchHint')}</p>
                                            {!sourcesState.data ? (
                                                <Pending state={sourcesState} />
                                            ) : !alternatives.length ? (
                                                <p className="text-sm text-muted-foreground">
                                                    {t('templateNoAlternatives')}
                                                </p>
                                            ) : (
                                                <div className="grid grid-cols-1 items-end gap-3 @md:grid-cols-[minmax(0,1fr)_auto]">
                                                    <Choice
                                                        title={t('templateSource')}
                                                        value={targetTemplateId}
                                                        disabled={busy}
                                                        empty={t('choose')}
                                                        options={alternatives.map(({ id, title, source }) => [
                                                            id,
                                                            source ? `${title} · ${sourceLabel(source, t)}` : title
                                                        ])}
                                                        set={selectTemplate}
                                                    />
                                                    <Button
                                                        variant="outline"
                                                        size="lg"
                                                        disabled={busy || !targetTemplateId || upgradeState.loading}
                                                        onClick={() => selectTemplate(targetTemplateId, true)}
                                                    >
                                                        <GitMerge />
                                                        {t('templatePreviewSwitch')}
                                                    </Button>
                                                </div>
                                            )}
                                        </div>
                                        {targetTemplateId && review}
                                        <OverwriteDraft
                                            busy={busy}
                                            onConfirm={() =>
                                                void runUpgradeAction('templateSync', {}, t('templateSyncSuccess'))
                                            }
                                        />
                                    </AccordionContent>
                                </AccordionItem>
                            </Accordion>
                        </>
                    ))}
                {(error || message) && (
                    <p role={error ? 'alert' : 'status'} className={error ? 'text-destructive' : 'text-success'}>
                        {error || message}
                    </p>
                )}
            </Group>
            {current && (current.onboarding || current.connectors.length > 0 || current.routines.length > 0) && (
                <Group title={t('templateSettings')} icon={SlidersHorizontal}>
                    <Hint>{t('templateSettingsHint')}</Hint>
                    <div className="grid grid-cols-1 gap-5">
                        {current.onboarding && (
                            <Card>
                                <CardHeader>
                                    <CardTitle>{t('templateOnboarding')}</CardTitle>
                                    <CardDescription>{current.onboarding.completionCriteria}</CardDescription>
                                </CardHeader>
                                <CardContent className="grid grid-cols-1 gap-3">
                                    {current.onboarding.preferences.map((key) => (
                                        <Text
                                            key={key}
                                            title={key}
                                            value={preferences[key] ?? ''}
                                            set={(text) => setPreferences((value) => ({ ...value, [key]: text }))}
                                        />
                                    ))}
                                    <Button
                                        className="w-fit"
                                        disabled={busy}
                                        onClick={() => update({ preferences }, t('templateSaved'))}
                                    >
                                        <Save />
                                        {t('savePreferences')}
                                    </Button>
                                    {current.state.completedAt && (
                                        <p className="flex items-center gap-2 text-sm text-success">
                                            <Check className="size-4" /> {t('templateCompleted')}
                                        </p>
                                    )}
                                    {!current.state.completedAt && (
                                        <p className="text-sm text-muted-foreground">{t('templateStartInChat')}</p>
                                    )}
                                    {current.state.firstResult && (
                                        <p className="whitespace-pre-wrap text-sm">{current.state.firstResult}</p>
                                    )}
                                </CardContent>
                            </Card>
                        )}
                        {current.connectors.length > 0 && (
                            <section className="grid grid-cols-1 gap-3">
                                <h4 className="font-semibold">{t('templateConnectors')}</h4>
                                {current.connectors.map((connector) => {
                                    const selected = current.state.connectors[connector.key]
                                    const selectedId =
                                        selected && typeof selected === 'object' && 'bindingId' in selected
                                            ? String(selected.bindingId)
                                            : ''
                                    return (
                                        <Card key={connector.key}>
                                            <CardContent className="grid grid-cols-1 gap-3">
                                                <Choice
                                                    title={connector.purpose}
                                                    description={[
                                                        connector.required
                                                            ? t('templateRequired')
                                                            : t('templateOptional'),
                                                        statusLabel(connector.status, t)
                                                    ].join(' · ')}
                                                    value={selectedId}
                                                    disabled={busy || !connector.options.length}
                                                    empty={t('templateChoose')}
                                                    options={connector.options.map((option) => [
                                                        option.bindingId,
                                                        option.label
                                                    ])}
                                                    set={(bindingId) => {
                                                        if (bindingId)
                                                            void update(
                                                                {
                                                                    connector: {
                                                                        key: connector.key,
                                                                        selection: { choice: 'binding', bindingId }
                                                                    }
                                                                },
                                                                t('templateSaved')
                                                            )
                                                    }}
                                                />
                                                {!connector.required && (
                                                    <Button
                                                        variant="ghost"
                                                        className="w-fit"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            void update(
                                                                {
                                                                    connector: {
                                                                        key: connector.key,
                                                                        selection: { choice: 'skip' }
                                                                    }
                                                                },
                                                                t('templateSaved')
                                                            )
                                                        }
                                                    >
                                                        {t('templateSkip')}
                                                    </Button>
                                                )}
                                            </CardContent>
                                        </Card>
                                    )
                                })}
                            </section>
                        )}
                        {current.routines.length > 0 && (
                            <section className="grid grid-cols-1 gap-3">
                                <h4 className="font-semibold">{t('templateRoutines')}</h4>
                                {current.routines.map((routine) => (
                                    <Card key={routine.key}>
                                        <CardHeader>
                                            <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                                                {routine.key}
                                                <Badge variant="secondary">
                                                    {routine.enabled ? t('enabled') : t('templatePaused')}
                                                </Badge>
                                            </CardTitle>
                                            <CardDescription>{routine.output}</CardDescription>
                                        </CardHeader>
                                        <CardContent className="grid grid-cols-1 gap-3">
                                            <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
                                                <Field title={t('templateSchedule')}>
                                                    <Input
                                                        className="h-9"
                                                        aria-label={t('templateSchedule')}
                                                        defaultValue={routine.expression}
                                                        id={`template-routine-${routine.key}`}
                                                    />
                                                </Field>
                                                <Field title={t('templateTimeZone')}>
                                                    <Input
                                                        className="h-9"
                                                        aria-label={t('templateTimeZone')}
                                                        defaultValue={routine.timeZone ?? ''}
                                                        id={`template-zone-${routine.key}`}
                                                    />
                                                </Field>
                                            </div>
                                            <Button
                                                variant="outline"
                                                className="w-fit"
                                                disabled={busy || !routine.supported}
                                                onClick={() => {
                                                    const expression = document.getElementById(
                                                        `template-routine-${routine.key}`
                                                    ) as HTMLInputElement | null
                                                    const zone = document.getElementById(
                                                        `template-zone-${routine.key}`
                                                    ) as HTMLInputElement | null
                                                    void action('templateRoutineUpdate', {
                                                        key: routine.key,
                                                        enabled: routine.enabled,
                                                        expression: expression?.value ?? routine.expression,
                                                        timeZone: zone?.value ?? routine.timeZone ?? ''
                                                    }).then(() => setupState.retry())
                                                }}
                                            >
                                                <Save />
                                                {t('templateSaveSchedule')}
                                            </Button>
                                        </CardContent>
                                    </Card>
                                ))}
                            </section>
                        )}
                    </div>
                </Group>
            )}
        </div>
    )
}

function CurrentTemplate({
    template,
    title,
    source,
    disabled,
    onCheck
}: {
    template: z.output<typeof setup>['currentTemplate']
    title?: string
    source?: string
    disabled: boolean
    onCheck: () => void
}) {
    const { t } = useText()
    return (
        <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4">
                <div className="grid min-w-0 gap-2">
                    <CardTitle>{title || template?.key || t('templateInfoUnavailable')}</CardTitle>
                    {template && (
                        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                            <div className="flex min-w-0 items-baseline gap-2">
                                <dt className="shrink-0 text-muted-foreground">{t('templateOrigin')}</dt>
                                <dd>{template.provider || sourceLabel(template.source || source, t)}</dd>
                            </div>
                            <div className="flex min-w-0 items-baseline gap-2">
                                <dt className="shrink-0 text-muted-foreground">{t('templateCurrentVersion')}</dt>
                                <dd>{template.version || t('templateNotRecorded')}</dd>
                            </div>
                        </dl>
                    )}
                </div>
                <Button disabled={disabled} onClick={onCheck}>
                    <RefreshCw />
                    {t('templateCheckUpdates')}
                </Button>
            </CardContent>
        </Card>
    )
}

function OverwriteDraft({ busy, onConfirm }: { busy: boolean; onConfirm: () => void }) {
    const { t } = useText()
    return (
        <Card>
            <CardHeader>
                <CardDescription>{t('templateSyncHint')}</CardDescription>
            </CardHeader>
            <CardContent>
                <AlertDialog>
                    <AlertDialogTrigger asChild>
                        <Button
                            variant="outline"
                            disabled={busy}
                            className="h-auto min-h-8 max-w-full whitespace-normal py-1.5"
                        >
                            <Download />
                            {t('templateSync')}
                        </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>{t('templateSync')}</AlertDialogTitle>
                            <AlertDialogDescription>{t('templateSyncConfirm')}</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                            <AlertDialogAction disabled={busy} onClick={onConfirm}>
                                {t('confirm')}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </CardContent>
        </Card>
    )
}

function UpgradePreview({
    switching,
    value,
    choices,
    setChoices,
    busy
}: {
    switching: boolean
    value: Upgrade
    choices: Record<string, 'keep' | 'replace'>
    setChoices: (value: Record<string, 'keep' | 'replace'>) => void
    busy: boolean
}) {
    const { t } = useText()
    return (
        <div className="grid grid-cols-1 gap-3">
            <Card className="bg-muted/40">
                <CardHeader>
                    <CardTitle>
                        {t('templateVersion')}: {value.version || '—'}
                    </CardTitle>
                    <CardDescription>{value.releaseNotes || t('templateNoReleaseNotes')}</CardDescription>
                    {!value.baselineAvailable && <p className="mt-2 text-warning">{t('templateNoBaseline')}</p>}
                </CardHeader>
            </Card>
            {!value.changes.length && !value.blocked.length && (
                <p className="text-sm text-muted-foreground">
                    {switching ? t('templateSameContent') : t('templateUpToDate')}
                </p>
            )}
            {value.changes.map((change) => (
                <Card key={change.section}>
                    <CardHeader>
                        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                            {change.section}
                            {change.conflict && (
                                <Badge variant="outline" className="text-warning">
                                    {t('templateConflict')}
                                </Badge>
                            )}
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="grid grid-cols-1 gap-2">
                        <Accordion type="single" collapsible>
                            <AccordionItem value={change.section}>
                                <AccordionTrigger>{t('templateCompare')}</AccordionTrigger>
                                <AccordionContent className="grid h-auto grid-cols-1 gap-2 @md:grid-cols-2">
                                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">
                                        {change.before}
                                    </pre>
                                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">
                                        {change.after}
                                    </pre>
                                </AccordionContent>
                            </AccordionItem>
                        </Accordion>
                        <Choice
                            title={t('templateChooseChange')}
                            disabled={busy}
                            value={choices[change.section]}
                            empty={t('choose')}
                            options={[
                                ['keep', t('templateKeep')],
                                ['replace', t('templateReplace')]
                            ]}
                            set={(choice) => {
                                const next = { ...choices }
                                if (choice === 'keep' || choice === 'replace') next[change.section] = choice
                                else delete next[change.section]
                                setChoices(next)
                            }}
                        />
                    </CardContent>
                </Card>
            ))}
        </div>
    )
}
