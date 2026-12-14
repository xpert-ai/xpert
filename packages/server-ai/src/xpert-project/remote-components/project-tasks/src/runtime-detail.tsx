import { viewPermissions, taskControls, type TaskPermissions } from './permissions'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { ExecutionResult } from './execution-result'
import { isViewVisible, useViewVisible } from './view-visibility'
import { CodingToolIcon } from '../../../../shared/coding-tools/coding-tool-icon'
import { executionProviderLabel } from './execution-provider'
import { useEffect, useState } from 'react'
import { z } from 'zod/v3'
import {
    Accordion,
    AccordionItem,
    AccordionTrigger,
    AccordionContent,
    Button,
    Textarea,
    Label
} from '@xpert-ai/shadcn-ui'
import {
    agentInvocationStatusSchema,
    agentRuntimeProgressSchema,
    projectTaskExecutionPurposeSchema,
    projectTaskEvidenceReferenceSchema,
    projectTaskReviewReportSchema,
    projectTaskDecisionSchema
} from '@xpert-ai/contracts'
import { request } from './bridge'
import { texts } from './i18n'
import { runtimeDetailTexts } from './runtime-detail-i18n'
import { outputResultSchema, RuntimeOutputs } from './runtime-outputs'

const receipt = z.object({ state: z.string(), lastError: z.string().nullish() })
const detailSchema = z.object({
    id: z.string(),
    revision: z.number(),
    status: z.string(),
    requirements: z.array(z.string()).nullish(),
    specificationSnapshot: z.object({ digest: z.string() }).nullish(),
    decisions: z.array(projectTaskDecisionSchema).default([]),
    decisionOptions: z
        .array(z.object({ implementationExecutionId: z.string().optional(), decisionRef: z.string().optional() }))
        .default([]),
    executions: z.array(
        z.object({
            id: z.string(),
            attempt: z.number(),
            invocationId: z.string().nullish(),
            invocationStatus: agentInvocationStatusSchema.nullish(),
            invocationRevision: z.number().optional(),
            runtimeProvider: z.string().optional(),
            runtimeToolId: z.string().optional(),
            executionBudget: z.object({ maxDurationSeconds: z.number(), deadline: z.string() }).optional(),
            purpose: projectTaskExecutionPurposeSchema.nullish(),
            progress: agentRuntimeProgressSchema.nullish(),
            observedAt: z.string().optional(),
            evidence: z.array(projectTaskEvidenceReferenceSchema).optional(),
            reviewReport: projectTaskReviewReportSchema.nullish(),
            result: outputResultSchema.nullish(),
            error: z.string().nullish(),
            observation: z.string().optional(),
            delivery: z.array(receipt).optional(),
            consumption: z.array(receipt).optional()
        })
    )
})
type Detail = z.output<typeof detailSchema>

export function RuntimeDetail({
    taskId,
    executionId,
    locale,
    section = 'history',
    permissions,
    openAttempt,
    openConversation
}: {
    taskId: string
    executionId: string
    locale: string
    section?: 'history' | 'outputs'
    permissions: TaskPermissions
    openAttempt: (id: string) => void
    openConversation: (id: string) => void
}) {
    const visible = useViewVisible()
    const t = runtimeDetailTexts(locale)
    const readOnlyHint = texts(locale).readOnlyHint
    const canNavigate = viewPermissions.can('execution.open')
    const receiptLabels: { [state: string]: string } = {
        pending: t.pending,
        sending: t.sending,
        received: t.received,
        processing: t.processing,
        processed: t.receiptProcessed,
        failed: t.failed,
        blocked: t.blocked
    }
    const [detail, setDetail] = useState<Detail | null>(null)
    const [error, setError] = useState(''),
        [busy, setBusy] = useState(false),
        [saved, setSaved] = useState(false)
    const [rationale, setRationale] = useState(''),
        [checks, setChecks] = useState('')
    useEffect(() => {
        setDetail(null)
        setError('')
        setRationale('')
        setChecks('')
        setSaved(false)
    }, [taskId, executionId])
    useEffect(() => {
        if (!visible) return
        let version: string | undefined
        let active = true,
            loading = false
        const load = async () => {
            if (loading || !isViewVisible()) return
            loading = true
            try {
                const response = await readDetail(version)
                if (!active || z.object({ notModified: z.literal(true) }).safeParse(response).success) return
                const data = z.object({ item: detailSchema, version: z.string() }).parse(response)
                version = data.version
                setDetail(data.item)
            } catch (error) {
                if (active) setError(error instanceof Error ? error.message : t.error)
            } finally {
                loading = false
            }
        }
        void load()
        const timer = window.setInterval(() => void load(), 5000)
        return () => {
            active = false
            window.clearInterval(timer)
        }
    }, [taskId, executionId, section, visible, t.error])
    const readDetail = (knownVersion?: string) =>
        request('requestData', {
            query: {
                parameters: {
                    contractVersion: 2,
                    resource: section === 'outputs' ? 'execution-artifacts' : 'execution-detail',
                    taskId,
                    executionId,
                    knownVersion
                }
            }
        })
    const canCheck = permissions.can('task.check')
    const canCancel = permissions.can('task.cancel')
    const canDecide = permissions.can('task.decide')
    const act = async (action: keyof typeof taskControls, input: object) => {
        if (!permissions.can(action)) return
        const actionKey = taskControls[action]
        setBusy(true)
        setError('')
        try {
            z.object({ success: z.literal(true) }).parse(await request('executeAction', { actionKey, input }))
            setSaved(actionKey === 'decide-task-reference')
            const result = z.object({ item: detailSchema }).parse(await readDetail())
            setDetail(result.item)
        } catch (error) {
            setError(error instanceof Error ? error.message : t.error)
        } finally {
            setBusy(false)
        }
    }
    const implementation = detail?.executions.find((item) => item.purpose?.type === 'implementation')
    const decision = detail?.decisionOptions.find(
        (item) => item.implementationExecutionId === implementation?.id && item.decisionRef
    )
    const decide = (outcome: 'accept' | 'rework') => {
        if (!decision?.decisionRef) return
        void act('task.decide', {
            requestId: createSecureUuid(),
            decisionRef: decision.decisionRef,
            outcome,
            rationale,
            checks: checks
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean)
        })
    }
    if (section === 'outputs')
        return (
            <RuntimeOutputs executions={detail?.executions} error={error} locale={locale} openAttempt={openAttempt} />
        )
    return (
        <section className="space-y-4 border-t pt-4" aria-label={t.evidence}>
            <h3 className="text-sm font-semibold">{t.evidence}</h3>
            <p className="text-xs text-muted-foreground">{t.sourceNote}</p>
            {error && (
                <p role="alert" className="break-words text-sm text-destructive">
                    {error}
                </p>
            )}
            {!!detail?.requirements?.length && (
                <div>
                    <h4 className="text-xs font-medium">{t.requirements}</h4>
                    <ul className="list-inside list-disc text-sm">
                        {detail.requirements.map((item, index) => (
                            <li key={index}>{item}</li>
                        ))}
                    </ul>
                </div>
            )}
            {detail?.executions
                .filter((item) => item.invocationId)
                .map((attempt) => (
                    <section key={attempt.id} className="min-w-0 space-y-2 border-t pt-3">
                        <h4 className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                            <CodingToolIcon
                                toolId={attempt.runtimeToolId}
                                provider={attempt.runtimeProvider}
                                decorative
                            />
                            #{attempt.attempt} ·{' '}
                            {attempt.purpose?.type === 'review'
                                ? attempt.purpose.mode === 'execution'
                                    ? t.executionReview
                                    : t.review
                                : t.implementation}{' '}
                            · {executionProviderLabel(attempt)}
                            {attempt.executionBudget && (
                                <span
                                    className="text-xs font-normal text-muted-foreground"
                                    title={`${t.deadline}: ${new Date(attempt.executionBudget.deadline).toLocaleString(locale)}`}
                                >
                                    · {t.duration}{' '}
                                    {Number((attempt.executionBudget.maxDurationSeconds / 3600).toFixed(2))} h
                                </span>
                            )}
                        </h4>
                        {attempt.purpose?.type === 'implementation' && attempt.purpose.reviewer && (
                            <p className="text-xs text-muted-foreground">
                                {t.reviewer} ·{' '}
                                {attempt.purpose.reviewer.mode === 'execution' ? t.executionMode : t.evidenceMode}
                            </p>
                        )}
                        {attempt.purpose?.type === 'implementation' && attempt.purpose.rework && (
                            <p className="break-words text-xs">
                                {t.reworkFindings}: {attempt.purpose.rework.feedback}
                            </p>
                        )}
                        <p className="text-xs">
                            {attempt.invocationStatus === 'unknown'
                                ? t.statusUnknown
                                : attempt.invocationStatus === 'waiting'
                                  ? t.waitingInput
                                  : attempt.invocationStatus
                                    ? t[attempt.invocationStatus]
                                    : t.pending}
                        </p>
                        {attempt.observation === 'restricted' && <p className="text-xs">{t.restricted}</p>}
                        {attempt.progress && (
                            <p className="text-sm">
                                {t[attempt.progress.source]} ·{' '}
                                {attempt.progress.phase === 'working'
                                    ? t.working
                                    : attempt.progress.phase === 'completed'
                                      ? t.completed
                                      : attempt.progress.phase}{' '}
                                {attempt.progress.summary}{' '}
                                {attempt.progress.steps &&
                                    `${attempt.progress.steps.completed}/${attempt.progress.steps.total}`}
                            </p>
                        )}
                        {attempt.observedAt && (
                            <p className="text-xs text-muted-foreground">
                                {t.observed}: {new Date(attempt.observedAt).toLocaleString(locale)}
                            </p>
                        )}
                        {attempt.invocationStatus === 'succeeded' && (
                            <p className="text-xs">
                                {detail.status === 'done'
                                    ? t.accepted
                                    : attempt.consumption?.some((item) => item.state === 'processed')
                                      ? t.processed
                                      : t.waiting}
                            </p>
                        )}
                        {(['delivery', 'consumption'] as const).map((key) =>
                            attempt[key]?.map((receipt, index) => (
                                <p key={`${key}-${index}`} className="break-words text-xs text-muted-foreground">
                                    {t[key]}: {receiptLabels[receipt.state] ?? receipt.state} {receipt.lastError}
                                </p>
                            ))
                        )}
                        <Button
                            size="sm"
                            variant="ghost"
                            disabled={!canNavigate}
                            title={canNavigate ? undefined : readOnlyHint}
                            className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                            onClick={() => openAttempt(attempt.id)}
                        >
                            {t.open}
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            disabled={!canNavigate}
                            title={canNavigate ? undefined : readOnlyHint}
                            className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                            onClick={() => openConversation(attempt.id)}
                        >
                            {t.conversation}
                        </Button>
                        {[...(attempt.delivery ?? []), ...(attempt.consumption ?? [])].some((item) =>
                            ['failed', 'blocked'].includes(item.state)
                        ) && (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={busy || !canCheck}
                                title={!canCheck ? readOnlyHint : undefined}
                                className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                                onClick={() => void act('task.check', { taskId, executionId: attempt.id })}
                            >
                                {t.requestCheck}
                            </Button>
                        )}
                        {attempt.error && <p className="break-words text-sm text-destructive">{attempt.error}</p>}
                        {attempt.reviewReport && (
                            <div className="space-y-2 break-words text-sm">
                                <div className="whitespace-pre-wrap">{attempt.reviewReport.markdown}</div>
                            </div>
                        )}
                        {attempt.purpose?.type === 'review' &&
                            attempt.invocationStatus === 'succeeded' &&
                            !attempt.reviewReport && <p className="text-sm">{t.unknown}</p>}
                        {attempt.result?.hasText && attempt.invocationRevision !== undefined && (
                            <Accordion type="single" collapsible>
                                <AccordionItem value="evidence">
                                    <AccordionTrigger
                                        disabled={!canNavigate}
                                        title={!canNavigate ? readOnlyHint : undefined}
                                    >
                                        {t.evidence}
                                    </AccordionTrigger>
                                    <AccordionContent>
                                        <ExecutionResult
                                            taskId={taskId}
                                            executionId={attempt.id}
                                            revision={attempt.invocationRevision}
                                            locale={locale}
                                        />
                                    </AccordionContent>
                                </AccordionItem>
                            </Accordion>
                        )}
                        {attempt.result?.artifacts?.map((artifact) => (
                            <p key={artifact.id} className="break-all text-xs">
                                {artifact.name} · {artifact.versionId}
                            </p>
                        ))}
                        {attempt.invocationStatus &&
                            !['succeeded', 'failed', 'cancelled'].includes(attempt.invocationStatus) && (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy || !canCancel}
                                    title={!canCancel ? readOnlyHint : undefined}
                                    className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                                    onClick={() => void act('task.cancel', { taskId, executionId: attempt.id })}
                                >
                                    {t.cancel}
                                </Button>
                            )}
                    </section>
                ))}
            {decision?.decisionRef && detail && ['review', 'blocked', 'in_progress'].includes(detail.status) && (
                <fieldset
                    disabled={!canDecide}
                    title={!canDecide ? readOnlyHint : undefined}
                    className="space-y-2 border-t pt-3 disabled:cursor-not-allowed"
                >
                    <Label htmlFor="decision-rationale">{t.rationale}</Label>
                    <Textarea
                        id="decision-rationale"
                        value={rationale}
                        onChange={(event) => setRationale(event.target.value)}
                    />
                    <Label htmlFor="decision-checks">{t.checks}</Label>
                    <Textarea id="decision-checks" value={checks} onChange={(event) => setChecks(event.target.value)} />
                    <div className="flex gap-2">
                        <Button
                            size="sm"
                            disabled={!canDecide || busy || !rationale.trim()}
                            onClick={() => decide('accept')}
                        >
                            {t.accept}
                        </Button>
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={!canDecide || busy || !rationale.trim()}
                            onClick={() => decide('rework')}
                        >
                            {t.rework}
                        </Button>
                    </div>
                </fieldset>
            )}
            {saved && (
                <p role="status" className="text-xs">
                    {t.saved}
                </p>
            )}
            {!!detail?.decisions.length && (
                <div className="space-y-2 border-t pt-3">
                    <h4 className="text-xs font-medium">{t.history}</h4>
                    {detail.decisions.map((item) => (
                        <div key={item.requestId} className="text-xs">
                            <p>
                                {item.outcome === 'accept' ? t.accept : t.rework} · {t[item.actorType]} ·{' '}
                                {new Date(item.decidedAt).toLocaleString(locale)}
                            </p>
                            <p>{item.rationale}</p>
                            {item.checks.map((check, index) => (
                                <p key={index}>{check}</p>
                            ))}
                        </div>
                    ))}
                </div>
            )}
        </section>
    )
}
