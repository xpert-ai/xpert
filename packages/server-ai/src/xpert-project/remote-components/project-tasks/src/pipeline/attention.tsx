import { viewPermissions, pipelinePermissions } from '../permissions'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { ClipboardCheck } from '@/icons/hugeicons'
import { useId, useRef, useState } from 'react'
import {
    Button,
    RadioGroup,
    RadioGroupItem,
    Select,
    SelectTrigger,
    SelectValue,
    SelectContent,
    SelectItem
} from '@xpert-ai/shadcn-ui'
import { decidePipeline, readPipelineEvidence, type PipelineGraph, type PipelineNode } from './bridge'
import type { PipelineTexts } from './i18n'
import type { ProjectPipelineJsonValue } from '@xpert-ai/contracts'
import { EvidenceContent } from './evidence-content'

export function PipelineAttention({
    graph,
    node,
    attention,
    t,
    reload
}: {
    graph: PipelineGraph
    node: PipelineNode
    attention: PipelineGraph['attentions'][number]
    t: PipelineTexts
    reload: () => Promise<void>
}) {
    const titleId = useId()
    const canDecide = pipelinePermissions(graph).can('pipeline.decide')
    const canReadEvidence = viewPermissions.can('pipeline.evidence')
    const outcomeLabelId = useId()
    const definition =
        graph.definition.executionAuthority === 'platform'
            ? graph.definition.nodes.find((item) => item.key === node.projection.key)
            : undefined
    const [outcome, setOutcome] = useState(''),
        [busy, setBusy] = useState(false),
        [error, setError] = useState('')
    const [evidence, setEvidence] = useState<ProjectPipelineJsonValue>()
    const request = useRef<{ key: string; id: string } | null>(null)
    const outcomeLabel = (value: string) =>
        definition?.kind === 'human_gate' ? (definition.outcomeLabels?.[value] ?? value) : value
    const submit = async () => {
        if (!canDecide || !attention.outcomes.includes(outcome) || busy) return
        const key = `${attention.id}:${attention.revision}:${outcome}`
        if (request.current?.key !== key) request.current = { key, id: createSecureUuid() }
        setBusy(true)
        setError('')
        try {
            await decidePipeline({
                requestId: request.current.id,
                attentionId: attention.id,
                expectedRevision: attention.revision,
                inputDigest: attention.inputDigest,
                generation: attention.generation,
                outcome,
                evidence: []
            })
            await reload()
        } catch {
            setError(t.actionFailed)
        } finally {
            setBusy(false)
        }
    }
    return (
        <section
            aria-labelledby={titleId}
            className="relative space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4 before:pointer-events-none before:absolute before:inset-y-3 before:start-0 before:w-[3px] before:bg-primary"
        >
            <div className="flex items-start gap-2.5">
                <ClipboardCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
                <div>
                    <h3 id={titleId} className="font-semibold">
                        {t.decision}
                    </h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                        {attention.reasonCode === 'NO_ELIGIBLE_APPROVERS'
                            ? t.noEligibleApprovers
                            : !pipelinePermissions(graph).can('pipeline.execute')
                              ? t.projectReadOnly
                              : attention.outcomes.length
                                ? t.decisionHint
                                : t.notAssignedApprover}
                    </p>
                </div>
            </div>
            <div className="flex flex-wrap gap-2 empty:hidden">
                {attention.inputEvidence.map((ref, index) => (
                    <Button
                        key={`${ref.objectKey}:${ref.version}`}
                        variant="outline"
                        size="sm"
                        disabled={busy || !canReadEvidence}
                        title={!canReadEvidence ? t.readOnlyHint : undefined}
                        className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                        onClick={() => {
                            setBusy(true)
                            setEvidence(undefined)
                            setError('')
                            void readPipelineEvidence(ref)
                                .then(setEvidence)
                                .catch(() => setError(t.actionFailed))
                                .finally(() => setBusy(false))
                        }}
                    >
                        {t.readEvidence} {index + 1}
                    </Button>
                ))}
            </div>
            {evidence !== undefined && <EvidenceContent value={evidence} t={t} />}
            {attention.outcomes.length > 0 && (
                <div className="space-y-2" title={canDecide ? undefined : t.readOnlyHint}>
                    <p id={outcomeLabelId} className="text-sm font-medium">
                        {t.chooseOutcome}
                    </p>
                    {attention.outcomes.length <= 4 ? (
                        <RadioGroup
                            aria-labelledby={outcomeLabelId}
                            value={outcome}
                            onValueChange={setOutcome}
                            disabled={!canDecide || busy}
                            className="gap-2 sm:grid-cols-2"
                        >
                            {attention.outcomes.map((value) => (
                                <label
                                    key={value}
                                    className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md border bg-background p-2.5 text-sm has-[[data-state=checked]]:border-primary"
                                >
                                    <RadioGroupItem value={value} />
                                    <span className="break-words">{outcomeLabel(value)}</span>
                                </label>
                            ))}
                        </RadioGroup>
                    ) : (
                        <Select value={outcome} onValueChange={setOutcome} disabled={!canDecide || busy}>
                            <SelectTrigger aria-labelledby={outcomeLabelId}>
                                <SelectValue placeholder={t.chooseOutcome} />
                            </SelectTrigger>
                            <SelectContent>
                                {attention.outcomes.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {outcomeLabel(value)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    )}
                </div>
            )}
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
            {attention.outcomes.length > 0 && (
                <Button
                    disabled={!canDecide || busy || !outcome}
                    title={canDecide ? undefined : t.readOnlyHint}
                    className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                    onClick={() => void submit()}
                >
                    {t.confirm}
                </Button>
            )}
        </section>
    )
}
