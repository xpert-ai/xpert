import { Accordion, AccordionContent, AccordionItem, AccordionTrigger, Button } from '@xpert-ai/shadcn-ui'
import type { ApprovalStep } from './approval-steps'
import type { PipelineTexts } from './i18n'
import { NodeStateLabel } from './node-state-label'

export type NodeDetailTab = 'overview' | 'evidence' | 'attempts'

export function ApprovalResult({
    steps,
    t,
    openNode
}: {
    steps: ApprovalStep[]
    t: PipelineTexts
    openNode?: (id: string, tab?: NodeDetailTab) => void
}) {
    const skipped = steps.filter(({ node }) => node.projection.state.applicability === 'excluded')
    const heading = steps.some(({ node }) => node.projection.state.applicability === 'selected')
        ? t.approvalResult
        : t.approvalPaths

    function renderStep({ node, outcomes, selectedOutcome, destination }: ApprovalStep) {
        const { state, evidence, title } = node.projection
        const chosen = state.applicability === 'selected'
        const excluded = state.applicability === 'excluded'
        const hasReceipt =
            chosen && state.lifecycle === 'completed' && state.runtime === 'succeeded' && evidence.length > 0
        const outcome = chosen
            ? (selectedOutcome ?? (outcomes.length === 1 ? outcomes[0] : title))
            : outcomes.join(' / ')

        return (
            <div
                key={node.id}
                className={
                    chosen
                        ? 'flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3'
                        : 'flex flex-wrap items-center justify-between gap-3 py-2 text-muted-foreground'
                }
            >
                <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs">
                        <NodeStateLabel value={state.applicability}>
                            {chosen ? t.chosenOutcome : excluded ? t.skippedOutcome : t.undetermined}
                        </NodeStateLabel>
                    </div>
                    <div className="break-words text-sm font-medium">{outcome}</div>
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 break-words text-xs text-muted-foreground">
                        {chosen && (
                            <span className="min-w-0">
                                {!hasReceipt && <>{title} · </>}
                                {!hasReceipt && state.readiness === 'blocked' && (
                                    <>
                                        <NodeStateLabel value="blocked">{t.blocked}</NodeStateLabel> ·{' '}
                                    </>
                                )}
                                <NodeStateLabel value={state.runtime}>
                                    {hasReceipt ? t.receiptRecorded : t[state.runtime]}
                                </NodeStateLabel>
                            </span>
                        )}
                        <span className="min-w-0">
                            {t.nextStep}
                            {destination.projection.title}
                        </span>
                    </div>
                </div>
                {openNode && (
                    <Button
                        variant={chosen ? 'outline' : 'ghost'}
                        size="sm"
                        onClick={() => openNode(node.id, hasReceipt ? 'evidence' : 'overview')}
                    >
                        {hasReceipt ? t.viewReceipt : t.viewStep}
                    </Button>
                )}
            </div>
        )
    }

    return (
        <section aria-label={heading} className="space-y-2">
            <h3 className="text-sm font-semibold">{heading}</h3>
            {steps.filter(({ node }) => node.projection.state.applicability !== 'excluded').map(renderStep)}
            {skipped.length > 0 && (
                <Accordion type="single" collapsible>
                    <AccordionItem value="skipped">
                        <AccordionTrigger className="text-muted-foreground">
                            {t.showSkippedPaths} ({skipped.length})
                        </AccordionTrigger>
                        <AccordionContent>{skipped.map(renderStep)}</AccordionContent>
                    </AccordionItem>
                </Accordion>
            )}
        </section>
    )
}
