import { useEffect, useState } from 'react'
import {
    projectSetupPreviewSchema,
    projectSetupResultSchema,
    resolveI18nText,
    type ProjectPipelineCatalog
} from '@xpert-ai/contracts'
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Checkbox } from '@xpert-ai/shadcn-ui'
import { z } from 'zod'
import { request } from '../bridge'
import { pipelineConfigurationTexts } from './configuration-i18n'

type Preview = z.output<typeof projectSetupPreviewSchema>
const response = z.object({ success: z.literal(true), data: projectSetupPreviewSchema })
type Item = ProjectPipelineCatalog['items'][number]

export function ProjectSetup({
    item,
    locale,
    refresh,
    locked
}: {
    item: Item
    locale: string
    refresh: (ids: Record<string, string>) => void
    locked: boolean
}) {
    const t = pipelineConfigurationTexts(locale).setup
    const [entry, setEntry] = useState('')
    const [sop, setSop] = useState('')
    const [ids, setIds] = useState<Record<string, string>>({})
    const [consent, setConsent] = useState(false)
    const [preview, setPreview] = useState<Preview>()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(false)
    const [version, reload] = useState(0)
    const { contributionKey } = item
    const { templateRef } = item.configuration.binding
    const types = item.configuration.template.projectTypes
    const projectType = types?.length === 1 ? types[0] : undefined
    const choice = sop ? { sopKey: sop, contributionKey, templateRef } : undefined
    useEffect(() => {
        if (!projectType) return
        let active = true
        setError(false)
        setPreview(undefined)
        setConsent(false)
        void request('executeAction', {
            actionKey: 'pipeline-setup-preview',
            input: { projectType, entryXpertId: entry || undefined, choice, appointmentIds: ids }
        })
            .then((value) => {
                if (!active) return
                const { data } = response.parse(value)
                const matches = data.scenarios.filter((s) =>
                    s.targets.some(
                        (target) => target.contributionKey === contributionKey && target.templateRef === templateRef
                    )
                )
                if (!entry && data.entries.length === 1) setEntry(data.entries[0].xpertId)
                else if (entry && !sop && matches.length === 1) setSop(matches[0].sopKey)
                else setPreview({ ...data, scenarios: matches })
            })
            .catch(() => {
                if (active) setError(true)
            })
        return () => {
            active = false
        }
    }, [entry, sop, ids, projectType, contributionKey, templateRef, version])
    const apply = async () => {
        if (!preview?.previewDigest || !choice || busy || locked) return
        setBusy(true)
        try {
            const value = await request('executeAction', {
                actionKey: 'pipeline-setup-apply',
                input: {
                    projectType,
                    choice,
                    entryXpertId: entry,
                    appointmentIds: preview.appointmentIds,
                    previewDigest: preview.previewDigest,
                    confirmInstallationLink: consent
                }
            })
            z.object({ success: z.literal(true), data: projectSetupResultSchema }).parse(value)
            refresh(preview.appointmentIds)
        } catch {
            setError(true)
        } finally {
            setBusy(false)
        }
    }
    if (error)
        return (
            <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                {t.checkAssignments}
                <Button variant="outline" size="sm" onClick={() => reload((v) => v + 1)}>
                    {t.refresh}
                </Button>
            </div>
        )
    if (!preview || (!preview.entries.length && !preview.issues.length)) return null
    if (preview.previewDigest && !preview.additions.length && !preview.requiresInstallationLink) return null
    return (
        <section className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
            <div className="font-medium">{t.title}</div>
            {!!preview.entries.length && (
                <Select
                    disabled={locked || busy}
                    value={entry}
                    onValueChange={(v) => {
                        setEntry(v)
                        setSop('')
                        setIds({})
                    }}
                >
                    <SelectTrigger aria-label={t.entry}>
                        <SelectValue placeholder={t.chooseEntry} />
                    </SelectTrigger>
                    <SelectContent>
                        {preview.entries.map((row) => (
                            <SelectItem key={row.xpertId} value={row.xpertId}>
                                {row.title}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
            {preview.scenarios.length > 1 && (
                <Select
                    value={sop}
                    disabled={locked || busy}
                    onValueChange={(v) => {
                        setSop(v)
                        setIds({})
                    }}
                >
                    <SelectTrigger aria-label={t.chooseSop}>
                        <SelectValue placeholder={t.chooseSop} />
                    </SelectTrigger>
                    <SelectContent>
                        {preview.scenarios.map((s) => (
                            <SelectItem key={s.sopKey} value={s.sopKey}>
                                {resolveI18nText(s.title, locale)}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
            {preview.slots
                .filter((slot) => slot.candidates.length > 1)
                .map((slot) => (
                    <Select
                        key={slot.slot}
                        value={preview.appointmentIds[slot.slot] ?? ''}
                        disabled={busy || locked}
                        onValueChange={(id) => setIds({ ...ids, [slot.slot]: id })}
                    >
                        <SelectTrigger aria-label={resolveI18nText(slot.label, locale) ?? slot.slot}>
                            <SelectValue placeholder={resolveI18nText(slot.label, locale)} />
                        </SelectTrigger>
                        <SelectContent>
                            {slot.candidates.map((c) => (
                                <SelectItem key={c.appointmentId} value={c.appointmentId}>
                                    {c.title}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                ))}
            {!!preview.additions.length && (
                <p>
                    {t.additions} · {preview.additions.map((row) => row.title).join(' / ')}
                </p>
            )}
            {!!preview.existing.length && (
                <p className="text-muted-foreground">
                    {t.existing} · {preview.existing.map((row) => row.title).join(' / ')}
                </p>
            )}
            {preview.issues.map((issue, i) => (
                <p key={i} className="text-muted-foreground">
                    {issue.slot}{' '}
                    {issue.code === 'APPOINTMENT_REQUIRED'
                        ? t.chooseAppointment
                        : issue.code === 'ROLE_UNAVAILABLE'
                          ? t.roleUnavailable
                          : t.scopeMismatch}
                </p>
            ))}
            {preview.requiresInstallationLink && preview.previewDigest && (
                <label className="flex items-center gap-2">
                    <Checkbox
                        disabled={busy || locked}
                        checked={consent}
                        onCheckedChange={(v) => setConsent(v === true)}
                    />
                    {t.linkInstallation} · {preview.installationLabel}
                </label>
            )}
            {preview.previewDigest && (
                <Button
                    size="sm"
                    disabled={busy || locked || (preview.requiresInstallationLink && !consent)}
                    onClick={() => void apply()}
                >
                    {t.confirm}
                </Button>
            )}
        </section>
    )
}
