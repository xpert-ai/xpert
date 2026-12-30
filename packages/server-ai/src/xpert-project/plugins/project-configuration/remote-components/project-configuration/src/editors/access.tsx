import { useState } from 'react'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    Switch
} from '@xpert-ai/shadcn-ui'
import { configurationI18n } from '../i18n'
import { mutate, Status, useEditor, type EditorProps } from './shared'

export function AccessEditor({ overview, permissions, locale }: EditorProps) {
    const t = configurationI18n(locale)
    const [pending, setPending] = useState<{
        projectId: string
        isPublic: boolean
        publicWorkbenchOnly?: boolean
        publicConversationHistory?: boolean
        expectedPublicConversationHistory: boolean
        expectedIsPublic: boolean
        expectedPublicWorkbenchOnly: boolean
    } | null>(null)
    const state = useEditor(async () => null, [])
    const owner = permissions.can('project.ownership.transfer')
    const active = overview.status === 'active'
    const canChange =
        owner &&
        overview.canChangeVisibility === true &&
        (active || (overview.status === 'deprecated' && overview.isPublic))
    const canPublish = canChange && active
    const current =
        pending !== null &&
        pending.projectId === overview.projectId &&
        pending.expectedIsPublic === overview.isPublic &&
        pending.expectedPublicWorkbenchOnly === !!overview.publicWorkbenchOnly &&
        pending.expectedPublicConversationHistory === !!overview.publicConversationHistory
    const lifecycleLabel =
        overview.status === 'active'
            ? t.t('statusActive')
            : overview.status === 'archived'
              ? t.t('statusArchived')
              : t.t('statusDeprecated')

    function requestVisibility(
        isPublic: boolean,
        publicWorkbenchOnly = !!overview.publicWorkbenchOnly,
        publicConversationHistory = false
    ) {
        if (!canChange || (isPublic && !canPublish) || state.busy) return
        setPending({
            projectId: overview.projectId,
            isPublic,
            ...(isPublic && { publicWorkbenchOnly }),
            ...(isPublic && publicWorkbenchOnly && { publicConversationHistory }),
            expectedPublicConversationHistory: !!overview.publicConversationHistory,
            expectedIsPublic: overview.isPublic,
            expectedPublicWorkbenchOnly: !!overview.publicWorkbenchOnly
        })
    }

    async function confirmVisibility() {
        setPending(null)
        if (!pending || !current || !canChange || (pending.isPublic && !canPublish)) return
        const { projectId: _projectId, ...next } = pending
        await state.run(() => mutate('visibility', next))
    }

    return (
        <div className="space-y-5">
            <div className="space-y-2">
                <p className="text-sm text-muted-foreground">{t.t('accessDescription')}</p>
                <dl className="grid gap-3 rounded-xl border bg-muted/20 p-4 text-sm sm:grid-cols-2">
                    <div>
                        <dt className="text-muted-foreground">{t.t('projectStatus')}</dt>
                        <dd className="mt-1 font-medium">{lifecycleLabel}</dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">{t.t('visibilityStatus')}</dt>
                        <dd className="mt-1 font-medium">
                            {overview.isPublic ? t.t('publicStatus') : t.t('privateStatus')}
                        </dd>
                    </div>
                </dl>
            </div>

            <section className="rounded-xl border p-4">
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <h3 className="font-medium">{t.t('publicAccess')}</h3>
                        <p className="mt-1 text-sm text-muted-foreground">
                            {overview.isPublic ? t.t('publicAccessEnabled') : t.t('publicAccessDisabled')}
                        </p>
                    </div>
                    <Switch
                        aria-label={t.t('publicAccess')}
                        checked={overview.isPublic}
                        disabled={!canChange || state.busy}
                        onCheckedChange={requestVisibility}
                    />
                </div>
                {overview.isPublic && (
                    <div className="mt-4 flex items-start justify-between gap-4 border-t pt-4">
                        <div>
                            <h3 className="font-medium">{t.t('workbenchOnly')}</h3>
                            <p className="mt-1 text-sm text-muted-foreground">
                                {t.t(overview.publicWorkbenchOnly ? 'workbenchOnlyHint' : 'fullPublicHint')}
                            </p>
                        </div>
                        <Switch
                            aria-label={t.t('workbenchOnly')}
                            checked={!!overview.publicWorkbenchOnly}
                            disabled={!canPublish || state.busy}
                            onCheckedChange={(value) => requestVisibility(true, value)}
                        />
                    </div>
                )}
                {overview.isPublic && overview.publicWorkbenchOnly && (
                    <div className="mt-4 flex items-start justify-between gap-4 border-t pt-4">
                        <div>
                            <h3 className="font-medium">{t.t('shareHistory')}</h3>
                            <p className="mt-1 text-sm text-muted-foreground">
                                {t.t(overview.publicConversationHistory ? 'historyShared' : 'historyPrivate')}
                            </p>
                        </div>
                        <Switch
                            aria-label={t.t('shareHistory')}
                            checked={!!overview.publicConversationHistory}
                            disabled={!canPublish || state.busy}
                            onCheckedChange={(value) => requestVisibility(true, true, value)}
                        />
                    </div>
                )}
                {!canChange && (
                    <p className="mt-3 text-sm text-muted-foreground">
                        {t.t(overview.status !== 'active' ? 'activeRequired' : owner ? 'useProjectPage' : 'ownerOnly')}
                    </p>
                )}
            </section>

            <Status {...state} locale={locale} />

            <AlertDialog
                open={current && (pending?.isPublic ? canPublish : canChange)}
                onOpenChange={(open) => !open && setPending(null)}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {pending?.isPublic
                                ? t.t(overview.isPublic ? 'changeScope' : 'enablePublicTitle')
                                : t.t('disablePublicTitle')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {pending?.isPublic
                                ? t.t(
                                      !pending.publicWorkbenchOnly
                                          ? 'enablePublicWarning'
                                          : pending.publicConversationHistory
                                            ? 'historyShared'
                                            : 'historyHiddenWarning'
                                  )
                                : t.t('disablePublicWarning')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {pending?.isPublic && !overview.isPublic && (
                        <div className="flex items-center justify-between gap-4">
                            <span>{t.t('workbenchOnly')}</span>
                            <Switch
                                aria-label={t.t('workbenchOnly')}
                                checked={!!pending.publicWorkbenchOnly}
                                onCheckedChange={(value) => requestVisibility(true, value)}
                            />
                        </div>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t.t('cancel')}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => void confirmVisibility()}>{t.t('confirm')}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
