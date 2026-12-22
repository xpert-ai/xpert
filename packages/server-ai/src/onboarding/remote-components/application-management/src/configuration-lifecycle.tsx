import { useLayoutEffect, useState } from 'react'
import { z } from 'zod/v3'
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel,
    Button,
    Input
} from '@xpert-ai/shadcn-ui'
import { applicationOverview } from '../../../../../../../libs/utils/application-directory'
import { action, type ViewDetail } from './gateway'
import { ApplicationUpdate } from './application-update'
import type { Labels } from './i18n'

const count = z.number().int().nonnegative()
const resources = z.object({ assistants: count, knowledgebases: count, toolsets: count, connectors: count })
export const managementSchema = z.object({
    state: z.enum(['bound', 'busy', 'draft']),
    canReset: z.boolean(),
    workspace: z.object({ name: z.string() }),
    resources,
    business: z.object({ linkedProjects: count, activeAppointments: count, retained: z.boolean() })
})
const previewSchema = z.object({
    workspaceName: z.string(),
    version: z.string().min(1).nullable(),
    business: z.object({ retained: z.boolean(), activeAppointments: count }),
    resources: resources.extend({ conversations: count, documents: count, other: count }),
    occupyingProjects: count,
    externalAssistants: count
})
type Preview = z.output<typeof previewSchema>
export type Management = z.output<typeof managementSchema>
export function ConfigurationLifecycle({
    detail,
    summary,
    labels,
    disabled,
    changed,
    removed,
    setBusy
}: {
    detail: ViewDetail
    summary: Management
    labels: Labels
    disabled: boolean
    changed: () => void
    removed: () => void
    setBusy: (busy: boolean) => void
}) {
    const { t, text } = labels
    const { appName, pluginName, displayName } = detail.application
    const input = { pluginName, appName, installationScope: 'organization' }
    const title = text(displayName) || appName
    const [open, show] = useState(false)
    const [impact, review] = useState<Preview>()
    const [confirm, type] = useState('')
    const [accepted, acknowledge] = useState(false)
    const [working, busy] = useState(false)
    const [error, fail] = useState(false)
    const [updating, update] = useState(false)
    const ready =
        !!impact?.version &&
        !impact.occupyingProjects &&
        (!impact.business.retained || accepted) &&
        !!title &&
        confirm === title
    useLayoutEffect(() => {
        setBusy(working || updating)
        return () => setBusy(false)
    }, [working, updating, setBusy])
    async function preview() {
        if (disabled || working || updating || !summary.canReset) return
        review(undefined)
        type('')
        acknowledge(false)
        fail(false)
        show(true)
        busy(true)
        try {
            review(previewSchema.parse(await action('reset-preview', input)))
        } catch {
            fail(true)
        } finally {
            busy(false)
        }
    }
    async function reset() {
        if (!ready || !impact || working || error || disabled || updating) return
        busy(true)
        try {
            z.object({ outcome: z.enum(['deleted', 'archived']) }).parse(
                await action('reset', {
                    ...input,
                    version: impact.version,
                    ...(accepted ? { acknowledgeArchive: true } : {})
                })
            )
            show(false)
            removed()
        } catch {
            fail(true)
            type('')
        } finally {
            busy(false)
        }
    }
    const describe = (r: Management['resources']) =>
        [
            t('experts', r.assistants),
            t('knowledgeCount', r.knowledgebases),
            t('toolCount', r.toolsets),
            t('connectorCount', r.connectors)
        ].join(' · ')
    return (
        <>
            <section className="space-y-2 rounded-xl border p-4 text-sm">
                <div className="font-medium">
                    {t('workspace')} · {summary.workspace.name}
                </div>
                <div className="text-muted-foreground">{describe(summary.resources)}</div>
                <div className="text-muted-foreground">
                    {t('projectsCount', summary.business.linkedProjects)} ·{' '}
                    {t('appointmentCount', summary.business.activeAppointments)}
                </div>
            </section>
            {detail.canUpdate && (
                <div className="flex flex-wrap items-start justify-between gap-3 border-t pt-4">
                    <div className="min-w-48 flex-1 space-y-1">
                        <h4 className="font-medium">{t('releaseTitle')}</h4>
                        <p className="text-xs text-muted-foreground">{t('updateHint')}</p>
                    </div>
                    <ApplicationUpdate
                        item={applicationOverview(detail)}
                        labels={labels}
                        disabled={disabled || working}
                        onBusy={update}
                        onComplete={changed}
                    />
                </div>
            )}
            {summary.canReset && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                    <div className="min-w-48 flex-1 space-y-1">
                        <h4 className="font-medium">{t('resetTitle')}</h4>
                        <p className="text-xs text-muted-foreground">{t('resetHint')}</p>
                    </div>
                    <Button
                        variant="outline"
                        className="text-destructive"
                        disabled={disabled || working || updating}
                        onClick={() => void preview()}
                    >
                        {t('previewReset')}
                    </Button>
                </div>
            )}
            <AlertDialog
                open={open}
                onOpenChange={(v) => {
                    if (!working) show(v)
                }}
            >
                <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
                    <AlertDialogTitle>
                        {t('resetTitle')} · {title}
                    </AlertDialogTitle>
                    <AlertDialogDescription>{t('resetWarning')}</AlertDialogDescription>
                    {error ? (
                        <p role="alert" className="text-sm text-destructive">
                            {t('failAction')}
                        </p>
                    ) : impact ? (
                        <div className="space-y-3 break-words text-sm">
                            <div className="space-y-1 rounded-lg bg-muted p-3">
                                <p>
                                    {t('workspace')} · {impact.workspaceName}
                                </p>
                                <p>{describe(impact.resources)}</p>
                                <p>
                                    {t('conversationCount', impact.resources.conversations)} ·{' '}
                                    {t('documentCount', impact.resources.documents)} ·{' '}
                                    {t('otherCount', impact.resources.other)}
                                </p>
                                {!!impact.externalAssistants && <p>{t('externalCount', impact.externalAssistants)}</p>}
                            </div>
                            {impact.occupyingProjects > 0 || !impact.version ? (
                                <p className="text-destructive">{t('occupied', impact.occupyingProjects)}</p>
                            ) : (
                                <>
                                    {impact.business.retained && (
                                        <label className="flex items-start gap-2">
                                            <input
                                                type="checkbox"
                                                className="mt-1"
                                                disabled={working}
                                                checked={accepted}
                                                onChange={(e) => acknowledge(e.target.checked)}
                                            />
                                            {t('retainHistory', impact.business.activeAppointments)}
                                        </label>
                                    )}
                                    <label className="block space-y-2">
                                        <span>{t('enterTitle').replace('{name}', () => title)}</span>
                                        <Input
                                            autoComplete="off"
                                            disabled={working}
                                            value={confirm}
                                            onChange={(e) => type(e.target.value)}
                                        />
                                    </label>
                                </>
                            )}
                        </div>
                    ) : (
                        <p role="status">{t('loading')}</p>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={working}>{t('cancel')}</AlertDialogCancel>
                        <Button
                            variant="destructive"
                            disabled={!ready || working || error}
                            onClick={() => void reset()}
                        >
                            {t('confirmReset')}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
