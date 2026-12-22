import { useEffect, useState } from 'react'
import { z } from 'zod/v3'
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel,
    AlertDialogAction,
    Button
} from '@xpert-ai/shadcn-ui'
import { Inbox, UserRound } from '@/icons/hugeicons'
import { action } from './gateway'
import type { Labels } from './i18n'
import { Feedback } from './shared'
import type { Target } from './team-sharing'

const queue = z.object({
    requests: z.array(
        z.object({
            id: z.string().uuid(),
            name: z.string().nullish(),
            email: z.string().nullish(),
            reason: z.string().nullish(),
            submittedAt: z.string().datetime()
        })
    )
})
type Submission = z.output<typeof queue>['requests'][number]
type Choice = { request: Submission; decision: 'approve' | 'reject' }

export function ExpertRequests({
    target,
    labels: { t },
    labels,
    name,
    setBusy,
    updateCount
}: {
    target: Target
    labels: Labels
    name: string
    setBusy: (busy: boolean) => void
    updateCount: (count: number) => void
}) {
    const [expert] = useState(target)
    const [requests, show] = useState<Submission[]>()
    const [choice, choose] = useState<Choice>()
    const [saving, save] = useState(false)
    const [failed, fail] = useState(false)
    const [message, notify] = useState('')
    const [revision, reload] = useState(0)
    useEffect(() => {
        let live = true
        fail(false)
        void action('expert-requests', expert)
            .then((value) => {
                if (!live) return
                const { requests } = queue.parse(value)
                show(requests)
                updateCount(requests.length)
            })
            .catch(() => {
                if (live) fail(true)
            })
        return () => {
            live = false
        }
    }, [expert, revision, updateCount])
    const applicant = (r: Submission) => r.name || r.email || t('unnamedApplicant')
    async function decide({ request, decision }: Choice) {
        if (saving) return
        save(true)
        setBusy(true)
        notify('')
        try {
            const expected = decision === 'approve' ? 'approved' : 'rejected'
            z.object({ status: z.literal(expected) }).parse(
                await action('review-expert-request', {
                    ...expert,
                    requestId: request.id,
                    submittedAt: request.submittedAt,
                    decision
                })
            )
            notify(t(expected))
        } catch {
            notify(t('reviewFailed'))
        } finally {
            show(undefined)
            reload((n) => n + 1)
            save(false)
            setBusy(false)
        }
    }
    return (
        <section className="flex min-h-0 flex-1 flex-col px-5 pb-3">
            <div className="min-h-0 flex-1 overflow-auto">
                {!requests || failed ? (
                    <Feedback
                        labels={labels}
                        busy={!failed}
                        error={failed ? t('requestsFailed') : ''}
                        retry={() => reload((n) => n + 1)}
                    />
                ) : requests.length === 0 ? (
                    <div className="flex flex-col items-center gap-3 py-12 text-muted-foreground">
                        <Inbox className="size-8" />
                        {t('noRequests')}
                    </div>
                ) : (
                    requests.map((r) => (
                        <article key={r.id} className="space-y-3 border-b py-4">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-full bg-muted p-2">
                                    <UserRound className="size-4" />
                                </span>
                                <div className="min-w-0 flex-1 break-words">
                                    <div className="font-medium">{applicant(r)}</div>
                                    {r.name && r.email && r.email !== r.name && (
                                        <div className="text-xs text-muted-foreground">{r.email}</div>
                                    )}
                                </div>
                                <time dateTime={r.submittedAt} className="text-xs text-muted-foreground">
                                    {new Date(r.submittedAt).toLocaleString(undefined, {
                                        dateStyle: 'short',
                                        timeStyle: 'short'
                                    })}
                                </time>
                            </div>
                            <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/60 px-3 py-2 text-sm leading-6">
                                {r.reason || t('noReason')}
                            </p>
                            <div className="flex justify-end gap-2">
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={saving}
                                    onClick={() => choose({ request: r, decision: 'reject' })}
                                >
                                    {t('reject')}
                                </Button>
                                <Button
                                    size="sm"
                                    disabled={saving}
                                    onClick={() => choose({ request: r, decision: 'approve' })}
                                >
                                    {t('approve')}
                                </Button>
                            </div>
                        </article>
                    ))
                )}
            </div>
            {message && (
                <p role="status" className="pt-3 text-sm">
                    {message}
                </p>
            )}
            <AlertDialog
                open={!!choice}
                onOpenChange={(open) => {
                    if (!open) choose(undefined)
                }}
            >
                <AlertDialogContent>
                    <AlertDialogTitle>
                        {t(choice?.decision === 'approve' ? 'confirmApproval' : 'confirmRejection')}
                    </AlertDialogTitle>
                    <AlertDialogDescription className="break-words">
                        {choice &&
                            t('reviewTarget')
                                .replace('{name}', () => name)
                                .replace('{user}', () => applicant(choice.request))}
                        {choice?.decision === 'approve' && <span className="mt-2 block">{t('accessHint')}</span>}
                    </AlertDialogDescription>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                if (choice) void decide(choice)
                            }}
                        >
                            {t(choice?.decision === 'approve' ? 'approve' : 'reject')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    )
}
