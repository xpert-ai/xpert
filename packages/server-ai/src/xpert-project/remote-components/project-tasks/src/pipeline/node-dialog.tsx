import { viewPermissions } from '../permissions'
import { nodeBusinessResult, BusinessResult, ParticipantConfiguration } from './participants'
import { OperationActions } from './operation-actions'
import type { ApprovalStep } from './approval-steps'
import { ApprovalResult, type NodeDetailTab } from './approval-result'
import { NodeStateLabel } from './node-state-label'
import { pipelineExecutions } from './executions'
import { DelegatedExecutionList } from '../delegated-executions'
import { executionProviderLabel } from '../execution-provider'
import { executionSummary, executionDuration, formatExecutionDuration } from '../execution-summary'
import { attemptTimes, isRunning } from '../model'
import { texts, dateTime } from '../i18n'
import { useState } from 'react'
import { FileText, ExternalLink } from '@/icons/hugeicons'
import {
    Button,
    Dialog,
    DialogContent,
    DialogHeader,
    DialogFooter,
    DialogClose,
    Badge,
    Accordion,
    AccordionItem,
    AccordionTrigger,
    AccordionContent,
    DialogTitle,
    DialogDescription,
    Tabs,
    TabsList,
    TabsTrigger,
    TabsContent
} from '@xpert-ai/shadcn-ui'
import type { Graph, Node } from '../bridge'
import { openTaskExecution, pipelineReturnPosition } from '../execution-navigation'
import type { PipelineGraph, PipelineNode } from './bridge'
import type { PipelineTexts } from './i18n'
import { NodePresentation } from './node-presentation'
import { NodeDiagnostics } from './node-diagnostics'
import { PipelineAttention } from './attention'
import { PipelineLifecycle } from './lifecycle'
import { ProviderActions } from './provider-actions'
import { PipelineEvidence } from './evidence'
import { PipelineNodeEntry } from './node-entry'
import { HandoffStatusCard } from './handoff-status'

export function PipelineNodeDialog({
    graph,
    node,
    locale,
    approvalSteps,
    openNode,
    initialTab = 'overview',
    projectId,
    t,
    reload,
    reloadResponsibilities = reload,
    close,
    onTask,
    now = Date.now()
}: {
    graph: PipelineGraph
    node: PipelineNode
    approvalSteps?: ApprovalStep[]
    openNode?: (id: string, tab?: NodeDetailTab) => void
    initialTab?: NodeDetailTab
    locale: string
    projectId?: string
    t: PipelineTexts
    now?: number
    reload: () => Promise<void>
    reloadResponsibilities?: () => Promise<void>
    close: () => void
    onTask: (task: Node, graph: Graph) => void
}) {
    const [error, setError] = useState('')
    const tasks = graph.tasks.tasks.filter((task) => node.taskIds.includes(task.id))
    const attempts = pipelineExecutions(graph, [node])
    const focusedEntry = graph.instance.authority === 'provider' || graph.nodeWorkbench
    const attention =
        !graph.historical && graph.instance.authority === 'platform'
            ? graph.attentions.find(
                  (item) =>
                      item.nodeInstanceId === node.id &&
                      item.kind === 'human' &&
                      item.source !== 'provider_action' &&
                      item.state === 'open'
              )
            : undefined
    const taskTexts = texts(locale)
    const observedAt =
        graph.historical && !graph.executionAttribution ? (graph.snapshotAt ? Date.parse(graph.snapshotAt) : NaN) : now
    const lane = graph.definition.lanes.find((lane) => lane.key === node.projection.laneKey)
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) close()
            }}
        >
            <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{node.projection.title}</DialogTitle>
                    <DialogDescription>
                        {lane?.label ?? t[node.projection.kind]} · {graph.historical ? t.history : t.scope}{' '}
                        {graph.round.sequence}
                    </DialogDescription>
                </DialogHeader>
                <Tabs defaultValue={initialTab} className="min-h-0 overflow-hidden">
                    <div className="shrink-0 overflow-x-auto">
                        <TabsList aria-label={t.nodeDetailsTabs}>
                            {[
                                { key: 'overview', label: t.overview },
                                { key: 'attempts', label: t.attempts, count: attempts.length },
                                { key: 'evidence', label: t.evidence, count: node.projection.evidence.length }
                            ].map((tab) => (
                                <TabsTrigger key={tab.key} value={tab.key}>
                                    {tab.label}
                                    {tab.count !== undefined && <Badge variant="secondary">{tab.count}</Badge>}
                                </TabsTrigger>
                            ))}
                        </TabsList>
                    </div>
                    <div className="min-h-0 overflow-y-auto overscroll-contain">
                        <TabsContent value="overview" forceMount className="space-y-5 data-[state=inactive]:hidden">
                            {attention && (
                                <PipelineAttention
                                    key={`${attention.id}:${attention.revision}:${attention.generation}`}
                                    graph={graph}
                                    node={node}
                                    attention={attention}
                                    t={t}
                                    reload={reload}
                                />
                            )}
                            <HandoffStatusCard graph={graph} node={node} t={t} />
                            {!!approvalSteps?.length && (
                                <ApprovalResult steps={approvalSteps} t={t} openNode={openNode} />
                            )}
                            {nodeBusinessResult(graph, node) && (
                                <BusinessResult result={nodeBusinessResult(graph, node)!} locale={locale} />
                            )}
                            {graph.responsibilities?.participants.some((item) =>
                                item.nodeKeys.includes(node.projection.nodeKey)
                            ) && (
                                <ParticipantConfiguration
                                    graph={graph}
                                    items={graph.responsibilities.participants.filter((item) =>
                                        item.nodeKeys.includes(node.projection.nodeKey)
                                    )}
                                    locale={locale}
                                    reload={reloadResponsibilities}
                                />
                            )}
                            <section aria-label={t.basicInformation}>
                                <h3 className="mb-4 text-sm font-semibold">{t.basicInformation}</h3>
                                <dl className="grid grid-cols-2 gap-x-6 gap-y-5 text-sm sm:gap-x-10">
                                    {(['lifecycle', 'runtime', 'readiness', 'applicability'] as const).map((key) => (
                                        <div key={key} className="min-w-0 even:border-l even:pl-6 sm:even:pl-8">
                                            <dt className="mb-1.5 text-xs text-muted-foreground">{t[key]}</dt>
                                            <dd className="break-words">
                                                <NodeStateLabel value={node.projection.state[key]}>
                                                    {t[node.projection.state[key]]}
                                                </NodeStateLabel>
                                            </dd>
                                        </div>
                                    ))}
                                </dl>
                            </section>
                            <NodePresentation node={node} locale={locale} t={t} />
                            {graph.instance.authority === 'platform' &&
                                !graph.historical &&
                                viewPermissions.can('pipeline.operations') && (
                                    <OperationActions
                                        key={`operation-actions:${node.id}`}
                                        graph={graph}
                                        node={node}
                                        locale={locale}
                                        t={t}
                                        reload={reload}
                                    />
                                )}
                            <PipelineLifecycle graph={graph} nodeId={node.id} t={t} reload={reload} />
                            {graph.instance.authority === 'provider' &&
                                !graph.historical &&
                                viewPermissions.can('pipeline.providers') && (
                                    <ProviderActions
                                        key={`actions:${node.id}`}
                                        graph={graph}
                                        node={node}
                                        locale={locale}
                                        t={t}
                                        reload={reload}
                                    />
                                )}
                            <section className="border-t pt-5" aria-label={t.relatedTasks}>
                                <h3 className="mb-3 text-sm font-semibold">{t.relatedTasks}</h3>
                                {!tasks.length && <p className="text-sm text-muted-foreground">{t.noTasks}</p>}
                                <div className="space-y-2">
                                    {tasks.map((task) => (
                                        <div
                                            key={task.id}
                                            className="flex items-center gap-3 rounded-lg border px-3 py-3 text-sm"
                                        >
                                            <FileText className="size-4 shrink-0 text-muted-foreground" />
                                            <span className="min-w-0 flex-1 break-words">{task.title}</span>
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                className="shrink-0"
                                                onClick={() => {
                                                    close()
                                                    onTask(task, { ...graph.tasks, canEditPlan: false })
                                                }}
                                            >
                                                {t.openTask}
                                                <ExternalLink />
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            </section>
                            <Accordion type="single" collapsible>
                                <AccordionItem value="technical">
                                    <AccordionTrigger>{t.versionTechnical}</AccordionTrigger>
                                    <AccordionContent className="space-y-3">
                                        <dl className="grid grid-cols-2 gap-3">
                                            <div>
                                                <dt className="text-xs text-muted-foreground">{t.freshness}</dt>
                                                <dd>
                                                    <NodeStateLabel value={node.projection.state.freshness}>
                                                        {t[node.projection.state.freshness]}
                                                    </NodeStateLabel>
                                                </dd>
                                            </div>
                                            <div>
                                                <dt className="text-xs text-muted-foreground">{t.details}</dt>
                                                <dd>{t[node.projection.kind]}</dd>
                                            </div>
                                        </dl>
                                        {!graph.historical &&
                                            graph.instance.authority === 'provider' &&
                                            node.projection.presentation && (
                                                <NodeDiagnostics
                                                    key={`diagnostics:${node.id}`}
                                                    graph={graph}
                                                    node={node}
                                                    t={t}
                                                />
                                            )}
                                    </AccordionContent>
                                </AccordionItem>
                            </Accordion>
                        </TabsContent>
                        <TabsContent value="attempts" forceMount className="space-y-3 data-[state=inactive]:hidden">
                            {!attempts.length && (
                                <p className="py-12 text-center text-sm text-muted-foreground">{t.noAttempts}</p>
                            )}
                            {attempts.map((attempt) => {
                                const summary = executionSummary(attempt, taskTexts),
                                    times = attemptTimes(attempt)
                                return (
                                    <article key={attempt.id} className="space-y-3 rounded-lg border p-4 text-sm">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0 space-y-1">
                                                <p className="break-words font-medium">
                                                    {tasks.find((task) => task.id === attempt.taskId)?.title ??
                                                        node.projection.title}{' '}
                                                    · #{attempt.attempt}
                                                </p>
                                                <p
                                                    className={
                                                        summary.failed ? 'text-destructive' : 'text-muted-foreground'
                                                    }
                                                >
                                                    {executionProviderLabel(attempt) ??
                                                        (attempt.agentExecutionId
                                                            ? 'Assistant'
                                                            : taskTexts.execution)}{' '}
                                                    · {summary.label}
                                                    {summary.businessResult
                                                        ? ` · ${taskTexts.outcome}: ${summary.businessResult}`
                                                        : ''}
                                                </p>
                                            </div>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                className="shrink-0 disabled:pointer-events-auto disabled:cursor-not-allowed"
                                                title={
                                                    viewPermissions.can('execution.open') ? undefined : t.readOnlyHint
                                                }
                                                disabled={
                                                    !viewPermissions.can('execution.open') ||
                                                    (!attempt.invocationId && !attempt.agentExecutionId)
                                                }
                                                onClick={() =>
                                                    void openTaskExecution(
                                                        attempt.id,
                                                        t.navigationError,
                                                        'execution',
                                                        pipelineReturnPosition(graph, attempt.id, node.id, true)
                                                    ).catch(() => setError(t.navigationError))
                                                }
                                            >
                                                {t.openExecution}
                                            </Button>
                                        </div>
                                        <dl className="grid grid-cols-2 gap-3">
                                            <div>
                                                <dt className="text-xs text-muted-foreground">{t.executionStart}</dt>
                                                <dd className="mt-1">{dateTime(times.start, locale)}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-xs text-muted-foreground">
                                                    {isRunning(attempt) && !times.end
                                                        ? t.executionElapsed
                                                        : t.executionDuration}
                                                </dt>
                                                <dd className="mt-1 tabular-nums">
                                                    {formatExecutionDuration(
                                                        executionDuration(attempt, observedAt),
                                                        locale
                                                    )}
                                                </dd>
                                            </div>
                                        </dl>
                                        {attempt.error && (
                                            <p className="whitespace-pre-wrap break-words text-destructive">
                                                {attempt.error}
                                            </p>
                                        )}
                                        <DelegatedExecutionList
                                            attempts={[attempt]}
                                            locale={locale}
                                            onError={setError}
                                            returnPosition={(child) =>
                                                pipelineReturnPosition(graph, child.id, node.id, true)
                                            }
                                        />
                                    </article>
                                )
                            })}
                        </TabsContent>
                        <TabsContent value="evidence" forceMount className="data-[state=inactive]:hidden">
                            <PipelineEvidence
                                key={`evidence:${node.id}:${JSON.stringify(node.projection.evidence)}`}
                                references={node.projection.evidence}
                                t={t}
                            />
                        </TabsContent>
                    </div>
                </Tabs>
                <div className="shrink-0">
                    {error && (
                        <p role="alert" className="mb-3 text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <DialogFooter>
                        <DialogClose asChild>
                            <Button variant="outline">{t.close}</Button>
                        </DialogClose>
                        {projectId &&
                            (graph.nodeWorkbench ||
                                (!graph.historical && node.projection.navigation?.kind === 'project_application')) && (
                                <PipelineNodeEntry
                                    key={`entry:${node.id}`}
                                    projectId={projectId}
                                    nodeId={node.id}
                                    instanceId={focusedEntry ? graph.instance.id : undefined}
                                    roundId={focusedEntry ? graph.roundId : undefined}
                                    t={t}
                                />
                            )}
                    </DialogFooter>
                </div>
            </DialogContent>
        </Dialog>
    )
}
