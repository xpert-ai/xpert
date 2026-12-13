import { makesCycle } from './swarm'
import { useState } from 'react'
import type { Connection } from '@xpert-ai/shadcn-ui/workflow-editor'
import { Button } from '@xpert-ai/shadcn-ui'
import { LinkOff, X, Network } from '@/icons/hugeicons'
import { AgentAvatar, AgentChoice } from '../identity'
import { Choice, Toggle } from '../ui'
import { useText } from '../i18n'
import type { Link, Graph } from './model'

export function candidate(c: Connection, key: string, old?: Link): Link | undefined {
    const type = c.sourceHandle === 'agent-out' ? 'agent' : c.sourceHandle === 'edge-out' ? 'edge' : undefined
    if (!type || c.targetHandle !== type + '-in' || (old && old.type !== type)) return
    return {
        key,
        from: c.source,
        to: c.target,
        type,
        readonly: false,
        required: type === 'agent' ? (old ? old.required : true) : undefined
    }
}
export function legalLink(graph: Graph, link?: Link) {
    if (!link || link.from === link.to || link.readonly) return false
    const a = graph.nodes.find((n) => n.key === link.from),
        b = graph.nodes.find((n) => n.key === link.to)
    if (!a || !b || a.readonly || b.readonly || a.group !== b.group) return false
    const others = graph.connections.filter((c) => c.key !== link.key)
    if (others.some((c) => c.from === link.from && c.to === link.to)) return false
    if (link.type === 'edge') return true
    return !makesCycle(graph, link)
}

type Props = {
    createRoute?: () => void
    graph: Graph
    link: Link
    apply: (value: Link) => void
    close: () => void
    disconnect?: () => void
}
export function ConnectionPanel({ graph, link, apply, close, disconnect, createRoute }: Props) {
    const { t } = useText()
    const [value, set] = useState(link)
    const agents = graph.nodes.filter((n) => !n.readonly)
    const source = agents.find((a) => a.key === value.from)
    const valid = legalLink(graph, value)
    const edited = value.from !== link.from || value.to !== link.to || value.required !== link.required
    const identities = graph.nodes.filter((n) => n.key === value.from || n.key === value.to)
    return (
        <div className="grid gap-4 p-4">
            <div className="flex items-center gap-2">
                <Network className="size-4" />
                <h3 className="flex-1 font-semibold">{t(disconnect ? 'flow.modify' : 'flow.connect')}</h3>
                <Button size="icon-sm" variant="ghost" aria-label={t('close')} onClick={close}>
                    <X />
                </Button>
            </div>
            {link.readonly ? (
                <>
                    <p>
                        {t('flow.readonly')} · {t(`flow.${link.type}`)}
                    </p>
                    {[link.from, link.to].map((id) => {
                        const a = identities.find((n) => n.key === id)
                        return (
                            a && (
                                <div key={id} className="flex gap-2">
                                    <AgentAvatar title={a.title} avatar={a.avatar} />
                                    {a.title}
                                </div>
                            )
                        )
                    })}
                </>
            ) : (
                <>
                    {disconnect ? (
                        <span className="text-muted-foreground">{t(`flow.${value.type}`)}</span>
                    ) : (
                        <Choice
                            title={t('flow.type')}
                            value={value.type}
                            options={[
                                ['agent', t('flow.agent')],
                                ['edge', t('flow.edge')],
                                ...(createRoute ? [['route', t('wf.route')] as [string, string]] : [])
                            ]}
                            set={(type) =>
                                type === 'route'
                                    ? createRoute?.()
                                    : set({
                                          ...value,
                                          type: type === 'edge' ? 'edge' : 'agent',
                                          required: type === 'agent' ? true : undefined
                                      })
                            }
                        />
                    )}
                    <AgentChoice
                        title={t('flow.from')}
                        agents={agents}
                        value={value.from}
                        set={(from) => set({ ...value, from })}
                    />
                    <AgentChoice
                        title={t('flow.to')}
                        agents={agents.filter((n) => n.group === source?.group && n.key !== value.from)}
                        value={value.to}
                        set={(to) => set({ ...value, to })}
                    />
                    {value.type === 'agent' && (
                        <Toggle
                            title={t('alwaysAvailable')}
                            hint={t('alwaysAvailableHint')}
                            value={!!value.required}
                            set={(required) => set({ ...value, required })}
                        />
                    )}
                    {!valid && value.to && (
                        <p role="alert" className="text-sm text-destructive">
                            {t('flow.invalid')}
                        </p>
                    )}
                    <Button disabled={!valid || (!!disconnect && !edited)} onClick={() => apply(value)}>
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
