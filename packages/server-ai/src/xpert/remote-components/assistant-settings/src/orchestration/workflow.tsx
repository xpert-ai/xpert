import {
    createWorkflowRegistry,
    MarkerType,
    type Edge,
    type WorkflowBlockNode
} from '@xpert-ai/shadcn-ui/workflow-editor'
import {
    Workflow as WorkflowIcon,
    Bot,
    Split,
    Terminal,
    FileText,
    Flag,
    MessagesSquare,
    LinkOff
} from '@/icons/hugeicons'
import { Button } from '@xpert-ai/shadcn-ui'
import { useState } from 'react'
import { AgentAvatar } from '../identity'
import { Choice } from '../ui'
import { useText } from '../i18n'
import {
    outputs,
    routeType,
    type StepKind,
    type Step
} from '../../../../assistant-settings/orchestration/workflow.schema'
import type { Workflow, Graph, Route } from './model'
type Text = ReturnType<typeof useText>['t']
export type Kind = StepKind | 'agent'
export function registry(t: Text) {
    return createWorkflowRegistry<Kind>([
        { kind: 'agent', group: t('wf.actions'), label: t('wf.agent'), description: t('wf.agentHint'), icon: <Bot /> },
        {
            kind: 'agent-workflow',
            group: t('wf.actions'),
            label: t('wf.entry'),
            description: t('wf.entryHint'),
            icon: <WorkflowIcon />
        },
        {
            kind: 'answer',
            group: t('wf.actions'),
            label: t('wf.answer'),
            description: t('wf.answerHint'),
            icon: <MessagesSquare />
        },
        { kind: 'if-else', group: t('wf.logic'), label: t('wf.if'), description: t('wf.ifHint'), icon: <Split /> },
        { kind: 'end', group: t('wf.logic'), label: t('wf.exit'), description: t('wf.exitHint'), icon: <Flag /> },
        {
            kind: 'assigner',
            group: t('wf.data'),
            label: t('wf.assign'),
            description: t('wf.assignHintShort'),
            icon: <Terminal />
        },
        {
            kind: 'template',
            group: t('wf.data'),
            label: t('wf.template'),
            description: t('wf.templateHint'),
            icon: <FileText />
        }
    ])
}
function portLabel(t: Text, step: Step | undefined, port?: string) {
    if (!port) return t('wf.next')
    if (port === 'else') return t('wf.else')
    if (port === 'fail') return t('wf.fail')
    if (step?.config?.type === 'if-else') {
        const i = step.config.cases.findIndex((c) => c.caseId === port)
        if (i >= 0) return t('wf.branch', i + 1)
    }
    return port
}
export function workflowNode(
    item: Workflow,
    graph: Graph,
    t: Text,
    definition: ReturnType<typeof registry>
): WorkflowBlockNode {
    const entry = definition.get(item.kind)
    const handles = new Set(item.config ? outputs(item.config) : [])
    for (const c of graph.routes) if (c.from === item.key) handles.add(c.port)
    const config = item.config
    return {
        id: item.key,
        type: 'workflow',
        position: item.position,
        ariaLabel: item.title,
        draggable: !item.readonly,
        connectable: !item.readonly,
        data: {
            title: item.title,
            label: entry?.label ?? item.kind,
            lockLabel: item.readonly ? t('flow.readonly') : undefined,
            icon: <span className="[&>svg]:size-4">{entry?.icon ?? <WorkflowIcon />}</span>,
            detail:
                config?.type === 'answer'
                    ? config.promptTemplate
                    : config?.type === 'agent-workflow'
                      ? config.toolName
                      : config?.type === 'template'
                        ? config.code
                        : config?.type === 'assigner'
                          ? config.assigners.map((a) => a.variableSelector).join(', ')
                          : undefined,
            outputs: [...handles].map((port) => ({
                id: port ? 'route-' + port : 'edge-out',
                label: port ? portLabel(t, item, port) : undefined,
                locked: !config || !outputs(config).includes(port)
            }))
        }
    }
}
export function workflowEdge(edge: Route, t: Text): Edge {
    const color = edge.port === 'fail' ? 'var(--destructive)' : 'var(--info)'
    return {
        id: edge.key,
        source: edge.from,
        target: edge.to,
        sourceHandle: edge.port ? 'route-' + edge.port : 'edge-out',
        targetHandle: 'edge-in',
        label: edge.type === 'workflow' ? t('wf.entry') : edge.port === 'fail' ? t('wf.fail') : undefined,
        style: { stroke: color, strokeWidth: 1.7, strokeDasharray: edge.type === 'workflow' ? undefined : '6 4' },
        markerEnd: { type: MarkerType.ArrowClosed, color },
        reconnectable: !edge.readonly,
        labelStyle: { fill: 'var(--foreground)' },
        labelBgStyle: { fill: 'var(--background)' }
    }
}
export function routeFor(graph: Graph, key: string, from: string, to: string, port?: string): Route | undefined {
    const a = graph.nodes.find((n) => n.key === from) ?? graph.workflows.find((n) => n.key === from)
    const b = graph.nodes.find((n) => n.key === to) ?? graph.workflows.find((n) => n.key === to)
    const type = routeType(a, b, port)
    if (
        !type ||
        graph.routes.some(
            (c) => c.key !== key && c.to === to && (type === 'workflow' || (c.from === from && c.port === port))
        )
    )
        return
    return { key, from, to, type, port, readonly: false }
}
export function RoutePanel({
    graph,
    initial,
    apply,
    close,
    disconnect
}: {
    graph: Graph
    initial: Route
    apply: (r: Route) => void
    close: () => void
    disconnect?: () => void
}) {
    const { t } = useText()
    const [value, set] = useState(initial)
    const { from, to, port, key } = value
    const items = [...graph.nodes, ...graph.workflows]
    const available = items.filter((n) => !n.group && !n.readonly)
    const start = items.find((n) => n.key === from)
    const ports = outputs(start && 'config' in start ? start.config : undefined)
    const choices = available.filter((n) => routeFor(graph, key, from, n.key, port))
    const next = routeFor(graph, key, from, to, port)
    const definitions = registry(t)
    const icon = (id: string) => {
        const agent = graph.nodes.find((n) => n.key === id)
        if (agent) return <AgentAvatar title={agent.title} avatar={agent.avatar} />
        const workflow = graph.workflows.find((n) => n.key === id)
        return workflow && (definitions.get(workflow.kind)?.icon ?? <WorkflowIcon className="size-4" />)
    }
    return (
        <div className="grid gap-3 p-4">
            <div className="flex items-center justify-between">
                <strong>{t('wf.link')}</strong>
                <Button variant="ghost" size="sm" onClick={close}>
                    {t('close')}
                </Button>
            </div>
            {initial.readonly ? (
                <p>
                    {t('flow.readonly')} · {start?.title} → {items.find((i) => i.key === to)?.title}
                </p>
            ) : (
                <>
                    <p className="text-xs text-muted-foreground">{t('wf.routeHint')}</p>
                    <Choice
                        title={t('wf.from')}
                        value={from}
                        icon={icon}
                        options={available
                            .filter((i) => !('config' in i) || i.config?.type !== 'end')
                            .map((i) => [i.key, i.title])}
                        set={(from) => {
                            const s = graph.workflows.find((i) => i.key === from)
                            set({ ...value, from, to: '', port: outputs(s?.config)[0] })
                        }}
                    />
                    <Choice
                        title={t('wf.port')}
                        value={port ? 'route-' + port : 'edge-out'}
                        options={ports.map((p) => [p ? 'route-' + p : 'edge-out', portLabel(t, start, p)])}
                        set={(id) => set({ ...value, to: '', port: id === 'edge-out' ? undefined : id.slice(6) })}
                    />
                    <Choice
                        title={t('wf.to')}
                        icon={icon}
                        value={to}
                        options={choices.map((n) => [n.key, n.title])}
                        set={(to) => set({ ...value, to })}
                    />
                    <Button
                        disabled={
                            !next ||
                            (!!disconnect && initial.from === from && initial.to === to && initial.port === port)
                        }
                        onClick={() => next && apply(next)}
                    >
                        {t('flow.apply')}
                    </Button>
                    {disconnect && (
                        <Button variant="outline" className="text-destructive" onClick={disconnect}>
                            <LinkOff />
                            {t('flow.disconnect')}
                        </Button>
                    )}
                </>
            )}
        </div>
    )
}
