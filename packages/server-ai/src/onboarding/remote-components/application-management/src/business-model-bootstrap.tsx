import { useEffect, useRef, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import type {
    BootstrapPlan,
    OrganizationModelChoice,
    OrganizationModelResult,
    OrganizationModelStep
} from './business-model'
import type { Labels } from './i18n'
import { Choice } from './shared'

export function OrganizationModelBootstrap({
    integrationId,
    revision,
    options,
    users,
    run,
    disabled,
    labels,
    onStart,
    onReady
}: {
    integrationId: string
    revision: number
    options: { version: string; modes: OrganizationModelChoice[] }
    users: OrganizationModelChoice[]
    run: (op: OrganizationModelStep) => Promise<OrganizationModelResult>
    labels: Labels
    disabled: boolean
    onStart: () => void
    onReady: (model: OrganizationModelChoice) => void
}) {
    const { t } = labels
    const [open, setOpen] = useState(false)
    const [workspaces, setWorkspaces] = useState<OrganizationModelChoice[]>([])
    const [sources, setSources] = useState<OrganizationModelChoice[]>([])
    const [workspace, setWorkspace] = useState('')
    const [source, setSource] = useState('')
    const [mode, setMode] = useState('')
    const [actor, setActor] = useState('')
    const [people, setPeople] = useState<string[]>([])
    const [plan, setPlan] = useState<BootstrapPlan | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const epoch = useRef(0)
    useEffect(
        () => () => {
            epoch.current++
        },
        []
    )
    async function request(step: OrganizationModelStep, receive: (r: OrganizationModelResult) => void) {
        const current = ++epoch.current
        setBusy(true)
        setError('')
        try {
            const result = await run(step)
            if (epoch.current === current) receive(result)
        } catch {
            if (epoch.current === current) setError(t('failAction'))
        } finally {
            if (epoch.current === current) setBusy(false)
        }
    }
    const locked = busy || disabled
    const selection = { integrationId, workspaceId: workspace, dataSourceId: source, mode, userIds: people, revision }
    return (
        <div className="space-y-3">
            <Button
                type="button"
                variant="outline"
                disabled={locked}
                aria-expanded={open}
                onClick={() => {
                    if (open) {
                        setOpen(false)
                        setPlan(null)
                        setWorkspace('')
                        setSource('')
                        setSources([])
                        setWorkspaces([])
                        setMode('')
                        setActor('')
                        setPeople([])
                        return
                    }
                    onStart()
                    setOpen(true)
                    void request({ step: 'bootstrap-workspaces', integrationId }, (r) => {
                        if (!('choices' in r) || !r.actorId) throw Error(t('failAction'))
                        setWorkspaces(r.choices)
                        setActor(r.actorId)
                        setPeople([r.actorId])
                    })
                }}
            >
                {t('prepareModel')}
            </Button>
            {open && (
                <>
                    <Choice
                        placeholder={t('select')}
                        id="bootstrap-workspace"
                        label={t('privateWorkspace')}
                        value={workspace}
                        options={workspaces}
                        disabled={locked}
                        update={(id) => {
                            setWorkspace(id)
                            setSource('')
                            setSources([])
                            setPlan(null)
                            void request({ step: 'bootstrap-sources', integrationId, workspaceId: id }, (r) => {
                                if (!('choices' in r)) throw Error(t('failAction'))
                                setSources(r.choices)
                            })
                        }}
                    />
                    <Choice
                        placeholder={t('select')}
                        id="bootstrap-source"
                        label={t('authorizedSource')}
                        value={source}
                        options={sources}
                        disabled={locked}
                        update={(id) => {
                            setSource(id)
                            setPlan(null)
                        }}
                    />
                    {workspace && !sources.length && !busy && !error && <p role="status">{t('bindSource')}</p>}
                    <Choice
                        placeholder={t('select')}
                        id="bootstrap-mode"
                        label={t('modelSource')}
                        value={mode}
                        options={options.modes}
                        disabled={locked}
                        update={(id) => {
                            setMode(id)
                            setPlan(null)
                        }}
                    />
                    <Choice
                        placeholder={t('select')}
                        id="bootstrap-members"
                        label={t('readers')}
                        options={users.filter((u) => !people.includes(u.id))}
                        value=""
                        disabled={locked || people.length >= 50}
                        update={(id) => {
                            setPlan(null)
                            setPeople((prev) => (prev.includes(id) ? prev : [...prev, id]))
                        }}
                    />
                    <div className="flex flex-wrap gap-2">
                        {users
                            .filter((u) => people.includes(u.id))
                            .map((u) =>
                                u.id === actor ? (
                                    <span key={u.id}>{u.label}</span>
                                ) : (
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        key={u.id}
                                        disabled={locked}
                                        aria-label={t('removeMember') + ' ' + u.label}
                                        onClick={() => {
                                            setPlan(null)
                                            setPeople((prev) => prev.filter((id) => id !== u.id))
                                        }}
                                    >
                                        {u.label} ×
                                    </Button>
                                )
                            )}
                    </div>
                    <p className="text-sm text-muted-foreground">{t('retainGrants')}</p>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={locked || !source || !mode || !actor}
                        onClick={() =>
                            void request({ step: 'bootstrap-plan', ...selection }, (r) => {
                                if (!('plan' in r)) throw Error(t('failAction'))
                                setPlan(r.plan)
                            })
                        }
                    >
                        {t('reviewModel')}
                    </Button>
                    {plan && (
                        <div className="space-y-2" aria-live="polite">
                            <p>
                                {plan.modelLabel} · {options.version} ·{' '}
                                {t(
                                    (
                                        {
                                            create: 'createModel',
                                            resume: 'resumeModel',
                                            reuse: 'reuseModel',
                                            conflict: 'conflictModel'
                                        } as const
                                    )[plan.state]
                                )}
                            </p>
                            <p>
                                {[
                                    workspaces.find((w) => w.id === workspace)?.label,
                                    sources.find((s) => s.id === source)?.label,
                                    options.modes.find((m) => m.id === mode)?.label,
                                    users
                                        .filter((u) => people.includes(u.id))
                                        .map((u) => u.label)
                                        .join(', ')
                                ].join(' · ')}
                            </p>
                            {plan.state === 'conflict' ? (
                                <p>
                                    {t('keepConfig')} {plan.differences.join(', ')}
                                </p>
                            ) : (
                                <Button
                                    type="button"
                                    disabled={locked}
                                    onClick={() =>
                                        void request(
                                            { step: 'bootstrap-apply', ...selection, receipt: plan.receipt },
                                            (r) => {
                                                if (!('model' in r)) throw Error(t('failAction'))
                                                setOpen(false)
                                                setPlan(null)
                                                onReady(r.model)
                                            }
                                        )
                                    }
                                >
                                    {t('confirmPreview')}
                                </Button>
                            )}
                        </div>
                    )}
                    {busy && <p role="status">{t('checking')}</p>}
                    {error && (
                        <p role="alert" className="text-destructive">
                            {error}
                        </p>
                    )}
                </>
            )}
        </div>
    )
}
