import { useLayoutEffect } from 'react'
import { api } from './gateway'
import type { OrganizationApplicationSetupForm } from '@xpert-ai/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Choice } from './shared'
import { OrganizationModelBootstrap } from './business-model-bootstrap'
import { Button } from '@xpert-ai/shadcn-ui'
import type {
    OrganizationModelChoice,
    OrganizationModelPreview,
    OrganizationModelStep,
    OrganizationSettings
} from './business-model'
import { requestModel } from './business-model'
import type { Labels } from './i18n'

export function OrganizationModelEditor({
    target,
    fields,
    bootstrap,
    users,
    revision,
    disabled,
    labels,
    onConfirmed
}: {
    target: { pluginName: string; appName: string }
    bootstrap?: { version: string; modes: OrganizationModelChoice[] }
    users: OrganizationModelChoice[]
    fields: { key: string; label: string }[]
    revision: number
    labels: Labels
    disabled: boolean
    onConfirmed: (
        queries: OrganizationSettings['queries'] | null,
        sources?: OrganizationApplicationSetupForm['sources']
    ) => void
}) {
    const { pluginName, appName } = target
    const { t } = labels
    const run = useCallback(
        (operation: OrganizationModelStep) => requestModel(pluginName, appName, operation),
        [pluginName, appName]
    )
    const latest = useRef(onConfirmed)
    useLayoutEffect(() => {
        latest.current = onConfirmed
    })
    const generation = useRef(0)
    const [connections, setConnections] = useState<OrganizationModelChoice[]>([])
    const [models, setModels] = useState<OrganizationModelChoice[]>([])
    const [connection, setConnection] = useState('')
    const [model, setModel] = useState('')
    const [preview, setPreview] = useState<OrganizationModelPreview | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    const request = useCallback(
        async (operation: OrganizationModelStep, receive: (value: Awaited<ReturnType<typeof run>>) => void) => {
            const token = ++generation.current
            setBusy(true)
            setError('')
            try {
                const result = await run(operation)
                if (generation.current === token) receive(result)
            } catch {
                if (generation.current === token) setError(t('failAction'))
            } finally {
                if (generation.current === token) setBusy(false)
            }
        },
        [run]
    )
    useEffect(() => {
        setConnection('')
        setModel('')
        setModels([])
        setConnections([])
        setPreview(null)
        setConfirmed(false)
        void request({ step: 'connections' }, (result) => {
            if (!('choices' in result)) throw Error(t('failAction'))
            setConnections(result.choices)
        })
        return () => {
            generation.current++
        }
    }, [request, revision])

    function invalidate() {
        generation.current++
        setBusy(false)
        setPreview(null)
        setError('')
        setConfirmed(false)
        onConfirmed(null)
    }
    function selectConnection(integrationId: string) {
        invalidate()
        setConnection(integrationId)
        setModel('')
        setModels([])
        void request({ step: 'models', integrationId }, (result) => {
            if (!('choices' in result)) throw Error(t('failAction'))
            setModels(result.choices)
        })
    }
    const selection = { integrationId: connection, modelId: model, revision }
    return (
        <div className="space-y-4">
            <Choice
                placeholder={t('select')}
                id="application-connection"
                label={t('modelConnectionLabel')}
                options={connections}
                value={connection}
                disabled={disabled || busy}
                update={selectConnection}
            />
            {!busy && !error && !connections.length && <p role="status">{t('noConnection')}</p>}
            {connection && (
                <Choice
                    placeholder={t('select')}
                    id="application-model"
                    label={t('businessModel')}
                    options={models}
                    value={model}
                    disabled={disabled || busy}
                    update={(id) => {
                        invalidate()
                        setModel(id)
                    }}
                />
            )}
            {connection && !busy && !error && !models.length && <p role="status">{t('noBusinessModel')}</p>}
            {connection && bootstrap && (
                <OrganizationModelBootstrap
                    labels={labels}
                    key={JSON.stringify([pluginName, appName, connection, revision, bootstrap.version])}
                    integrationId={connection}
                    revision={revision}
                    options={bootstrap}
                    users={users}
                    run={run}
                    disabled={disabled || busy}
                    onStart={invalidate}
                    onReady={(item) => {
                        invalidate()
                        setModels((previous) => [...previous.filter((m) => m.id !== item.id), item])
                        setModel(item.id)
                        void request(
                            { step: 'preview', integrationId: connection, modelId: item.id, revision },
                            (result) => {
                                if (!('receipt' in result)) throw Error(t('failAction'))
                                setPreview(result)
                            }
                        )
                    }}
                />
            )}
            {model && (
                <Button
                    type="button"
                    variant="outline"
                    disabled={disabled || busy}
                    onClick={() => {
                        invalidate()
                        void request({ step: 'preview', ...selection }, (result) => {
                            if (!('receipt' in result)) throw Error(t('failAction'))
                            setPreview(result)
                        })
                    }}
                >
                    {t('previewQueries')}
                </Button>
            )}
            {busy && <p role="status">{t('checking')}</p>}
            {error && (
                <p role="alert" className="text-destructive">
                    {error}
                </p>
            )}
            {preview && (
                <div className="space-y-3">
                    {preview.queries.map((q) => (
                        <div key={q.key} className="space-y-1">
                            <p className="font-medium">
                                {fields.find((f) => f.key === q.key)?.label ?? q.key} · {t('rowCount', q.rowCount)}
                            </p>
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead>
                                        <tr>
                                            {q.fields.map((f) => (
                                                <th key={f.id} className="px-2">
                                                    {f.label}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {q.sample.map((row, i) => (
                                            <tr key={i}>
                                                {q.fields.map((f) => (
                                                    <td key={f.id} className="px-2">
                                                        {String(row[f.id] ?? '—')}
                                                    </td>
                                                ))}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    ))}
                    <Button
                        type="button"
                        variant="outline"
                        disabled={disabled || busy || confirmed}
                        onClick={() => {
                            const token = ++generation.current
                            setBusy(true)
                            setError('')
                            void (async () => {
                                try {
                                    const result = await run({
                                        step: 'confirm',
                                        ...selection,
                                        receipt: preview.receipt
                                    })
                                    if (generation.current !== token) return
                                    if (!('queries' in result) || 'receipt' in result) throw Error(t('failAction'))
                                    // Confirmation can create a new source version. Recheck access and preserve concurrent form edits.
                                    const fresh = await api.settings({
                                        pluginName,
                                        appName,
                                        installationScope: 'organization'
                                    })
                                    if (generation.current !== token) return
                                    if (fresh.settings.revision !== revision) {
                                        setError(t('conflict'))
                                        return
                                    }
                                    latest.current(result.queries, fresh.sources)
                                    setConfirmed(true)
                                } catch {
                                    if (generation.current === token) setError(t('failAction'))
                                } finally {
                                    if (generation.current === token) setBusy(false)
                                }
                            })()
                        }}
                    >
                        {confirmed ? t('modelConfirmed') : t('confirmQueries')}
                    </Button>
                </div>
            )}
        </div>
    )
}
