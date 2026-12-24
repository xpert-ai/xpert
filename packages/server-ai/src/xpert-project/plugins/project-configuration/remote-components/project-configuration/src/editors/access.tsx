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
    const [pending, setPending] = useState<boolean | null>(null)
    const state = useEditor(async () => null, [])
    const canChange = permissions.can('project.ownership.transfer') && overview.status === 'active'
    const lifecycleLabel =
        overview.status === 'active'
            ? t.t('statusActive')
            : overview.status === 'archived'
              ? t.t('statusArchived')
              : t.t('statusDeprecated')

    function requestVisibility(next: boolean) {
        if (!canChange || next === overview.isPublic || state.busy) return
        setPending(next)
    }

    async function confirmVisibility() {
        const next = pending
        setPending(null)
        if (next === null) return
        await state.run(() => mutate('visibility', { isPublic: next }))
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
                {!canChange && (
                    <p className="mt-3 text-sm text-muted-foreground">
                        {overview.status === 'active' ? t.t('ownerOnly') : t.t('activeRequired')}
                    </p>
                )}
            </section>

            <Status {...state} locale={locale} />

            <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {pending ? t.t('enablePublicTitle') : t.t('disablePublicTitle')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {pending ? t.t('enablePublicWarning') : t.t('disablePublicWarning')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t.t('cancel')}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => void confirmVisibility()}>{t.t('confirm')}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
