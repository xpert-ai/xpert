import { llmRole } from '../../../../shared/remote-components/model-role'
import { useState } from 'react'
import { Button, Badge } from '@xpert-ai/shadcn-ui'
import {
    ExternalLink,
    Plus,
    Link,
    LinkOff,
    Users,
    Network,
    Bot,
    BookOpen,
    ListOrdered,
    Puzzle,
    Check
} from '@/icons/hugeicons'
import { z } from 'zod'
import { avatar, label, model, move, type Values } from './model'
import { AgentAvatar, AgentChoice } from './identity'
import { Empty, Find, Group, Hint, Pending, Sort, useData } from './ui'
import { useText } from './i18n'
import { SubagentDialog } from './subagent-dialog'
import { MiddlewareDialog } from './middleware-dialog'
import { items, schema, selectedSkillIds } from './provider-schema'

const middleware = z.object({
    key: z.string().optional(),
    title: z.string().nullish(),
    provider: z.string(),
    required: z.boolean(),
    shared: z.boolean().optional(),
    options: z.record(z.unknown()),
    tools: z.record(z.boolean())
})
const agent = z.object({
    toolNames: z.array(z.string()).default([]),
    key: z.string(),
    title: z.string(),
    description: z.string(),
    prompt: z.string(),
    parentKey: z.string().nullish(),
    primary: z.boolean(),
    readonly: z.boolean().optional(),
    relationLocked: z.boolean().optional(),
    group: z.string().optional(),
    avatar: avatar.nullish().catch(undefined),
    required: z.boolean(),
    disableMessageHistory: z.boolean(),
    defaultModelRole: llmRole.optional(),
    copilotModel: model.nullable(),
    middlewares: z.array(middleware)
})
const listing = z.object({
    agents: z.array(agent),
    skills: items,
    attached: z.array(z.object({ key: z.string(), title: z.string(), parentKey: z.string().optional() })),
    experts: z.array(z.object({ id: z.string(), title: z.string() })),
    providers: z.array(z.object({ name: z.string(), skills: z.boolean(), label, description: label, schema }))
})
export type Listing = z.output<typeof listing>
export type Provider = Listing['providers'][number]
export type Agent = z.output<typeof agent>
export type Middleware = z.output<typeof middleware>
export type Write = (op: () => Promise<void>) => void
export type GraphProps = {
    xpertId: string
    commit: (change: object) => void
    dirty: (flag: boolean) => void
    run: Write
    open: (target: string, id?: string) => void
}

export function Graph({
    openCanvas,
    section,
    assistantAvatar,
    owner,
    setOwner,
    busy,
    error,
    ...props
}: GraphProps & {
    openCanvas: (key?: string) => void
    assistantAvatar: Values['general']['avatar']
    section: string
    owner: string
    setOwner: (key: string) => void
    busy: boolean
    error: string
}) {
    const state = useData(section, listing)
    const { t, local } = useText()
    const [query, search] = useState('')
    const data = state.data
    if (!data) return <Pending state={state} />
    const { attached, experts, providers } = data
    const agents = data.agents.map((agent) =>
        agent.primary && !agent.avatar?.url && !agent.avatar?.emoji ? { ...agent, avatar: assistantAvatar } : agent
    )
    const primary = agents.find((a) => a.primary)
    const current = agents.find((a) => a.key === owner) ?? primary
    if (!current) return <p>{t('primaryAgentRequired')}</p>
    const agentKey = current.key
    const selector = <AgentChoice agents={agents} title={t('callingAgent')} value={agentKey} set={setOwner} />
    const openOrchestration = (id: string) => (
        <Button size="sm" variant="ghost" onClick={() => props.open('orchestration', id)}>
            <ExternalLink />
            {t('section.orchestration')}
        </Button>
    )
    const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase())
    if (section === 'externalExperts') {
        const results = experts.filter((x) => matches(x.title))
        return (
            <>
                {selector}
                <Group title={t('linked')} icon={Link} action={<Badge variant="secondary">{attached.length}</Badge>}>
                    {!attached.length && <Empty icon={LinkOff}>{t('noneLinked')}</Empty>}
                    <div className="grid grid-cols-1 divide-y">
                        {attached.map((a) => {
                            const parent = agents.find((k) => k.key === a.parentKey)
                            return (
                                <div
                                    className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0"
                                    key={a.key}
                                >
                                    <div className="flex min-w-36 flex-1 items-center gap-3">
                                        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-info/10 text-info">
                                            <Bot className="size-5" />
                                        </span>
                                        <div className="grid min-w-0 gap-0.5">
                                            <span className="font-medium">{a.title}</span>
                                            {parent && (
                                                <span className="text-xs text-muted-foreground">
                                                    {t('callingAgent')} · {parent.title}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <div className="ml-auto flex items-center gap-2">
                                        {openOrchestration(a.key)}
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => props.commit({ kind: 'detach', key: a.key })}
                                        >
                                            <LinkOff />
                                            {t('unlink')}
                                        </Button>
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                </Group>
                <Group title={t('publishedExperts')} icon={Users}>
                    <Find title={t('findExpert')} query={query} set={search} />
                    {!results.length && <Empty icon={Users}>{t(experts.length ? 'noMatches' : 'noExperts')}</Empty>}
                    <div className="grid grid-cols-1 divide-y">
                        {results.map((x) => (
                            <div key={x.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                                <span
                                    className="grid size-9 shrink-0 place-items-center rounded-full bg-muted font-semibold"
                                    aria-hidden
                                >
                                    {Array.from(x.title)[0]}
                                </span>
                                <span className="min-w-0 flex-1 font-medium">{x.title}</span>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                        props.commit({ kind: 'attach', expertId: x.id, parentKey: agentKey })
                                    }
                                >
                                    <Plus />
                                    {t('add')}
                                </Button>
                            </div>
                        ))}
                    </div>
                </Group>
            </>
        )
    }
    if (section === 'subagents') {
        const editor = (agent?: Agent) => (
            <SubagentDialog
                agents={agents}
                agent={agent}
                defaultParent={agentKey}
                commit={props.commit}
                dirty={props.dirty}
                busy={busy}
                error={error}
            />
        )
        return (
            <>
                <Group title={t('team')} icon={Network} action={editor()}>
                    {agents.length === 1 && <Empty icon={Network}>{t('noSubagents')}</Empty>}
                    <div className="grid grid-cols-1 divide-y">
                        {agents
                            .filter((a) => !a.primary)
                            .map((a) => {
                                const parent = agents.find((p) => p.key === a.parentKey)
                                return (
                                    <div key={a.key} className="flex items-start gap-3 py-5 first:pt-0 last:pb-0">
                                        <AgentAvatar avatar={a.avatar} title={a.title} size="lg" />
                                        <div className="grid min-w-0 flex-1 grid-cols-1 gap-1.5">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="text-base font-semibold">{a.title}</span>
                                                {a.required && (
                                                    <Badge variant="secondary">{t('alwaysAvailable')}</Badge>
                                                )}
                                                {a.disableMessageHistory && (
                                                    <Badge variant="outline">{t('independentContext')}</Badge>
                                                )}
                                            </div>
                                            {a.description && (
                                                <p className="line-clamp-3 leading-relaxed text-muted-foreground">
                                                    {a.description}
                                                </p>
                                            )}
                                            {parent && (
                                                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                                    <Network className="size-3.5 shrink-0" />
                                                    {t('parent')} · {parent.title}
                                                </span>
                                            )}
                                        </div>
                                        {a.readonly ? (
                                            <span className="text-xs text-muted-foreground">{t('flow.readonly')}</span>
                                        ) : a.relationLocked ? (
                                            <Button size="sm" variant="outline" onClick={() => openCanvas(a.key)}>
                                                <Network />
                                                {t('flow.editOnCanvas')}
                                            </Button>
                                        ) : (
                                            editor(a)
                                        )}
                                    </div>
                                )
                            })}
                    </div>
                </Group>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
                    <span>{t('canvasHint')}</span>
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => openCanvas()}>
                            <Network />
                            {t('section.orchestration')}
                        </Button>
                    </div>
                </div>
            </>
        )
    }
    const skills = section === 'skills'
    const list = current.middlewares
    const available = providers.filter((p) => p.skills === skills)
    const visible = list.filter((m) => !!providers.find((p) => p.name === m.provider)?.skills === skills)
    const editor = (item?: Middleware) => (
        <MiddlewareDialog
            xpertId={props.xpertId}
            skills={skills}
            item={item}
            owner={current}
            providers={available}
            catalog={data.skills}
            busy={busy}
            error={error}
            commit={props.commit}
            dirty={props.dirty}
            run={props.run}
        />
    )
    const assigned = new Set<string>()
    const catalog = data.skills.filter((s) => matches(s.name))
    const rows = visible.map((m) => {
        const i = list.indexOf(m)
        const info = available.find((p) => p.name === m.provider)
        const name = local(info?.label, m.provider)
        const title = m.title || name
        const ids = skills ? selectedSkillIds(info?.schema, m.options) : new Set<string>()
        for (const id of ids) assigned.add(id)
        const tools = Object.values(m.tools)
        return (
            <div key={m.key} className="grid min-w-0 grid-cols-1 gap-3 py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-info/10 text-sm font-semibold text-info tabular-nums">
                        {String(i + 1).padStart(2, '0')}
                    </span>
                    <div className="grid min-w-32 flex-1 gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{title}</span>
                            {m.required && <Badge variant="secondary">{t('required')}</Badge>}
                            {m.shared && <Badge variant="outline">{t('shared')}</Badge>}
                        </div>
                        <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                            {title !== name && <span>{name}</span>}
                            {skills ? (
                                <span>{t('selectedCount', ids.size)}</span>
                            ) : (
                                !!tools.length && <span>{t('toolsCount', tools.filter(Boolean).length)}</span>
                            )}
                        </div>
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                        {editor(m)}
                        <Sort
                            i={i}
                            n={list.length}
                            onMove={(to) =>
                                props.commit({ kind: 'order', agentKey, order: move(list, i, to).map((n) => n.key) })
                            }
                            remove={() => props.commit({ kind: 'remove', agentKey, key: m.key })}
                        />
                    </div>
                </div>
                {ids.size > 0 && (
                    <div className="flex flex-wrap gap-2 @sm:pl-12">
                        {Array.from(ids).map((id) => (
                            <Badge
                                key={id}
                                className="max-w-full whitespace-normal border-info/20 bg-info/5 px-2.5 py-1 text-info"
                                variant="outline"
                            >
                                <Check />
                                {data.skills.find((s) => s.id === id)?.name ?? id}
                            </Badge>
                        ))}
                    </div>
                )}
            </div>
        )
    })
    return (
        <>
            {selector}
            <Group
                title={t(skills ? 'configuredSkills' : 'steps')}
                icon={skills ? BookOpen : ListOrdered}
                action={!skills || !visible.length ? editor() : undefined}
            >
                {rows.length ? (
                    <div className="grid grid-cols-1 divide-y">{rows}</div>
                ) : (
                    <Empty icon={skills ? BookOpen : Puzzle}>{t('noConfiguration')}</Empty>
                )}
                {!skills && visible.length < list.length && <Hint>{t('completeOrder')}</Hint>}
            </Group>
            {skills && (
                <Group
                    title={t('availableSkills')}
                    icon={Puzzle}
                    action={<Badge variant="secondary">{data.skills.length}</Badge>}
                >
                    {data.skills.length > 8 && <Find title={t('search')} query={query} set={search} />}
                    <div className="grid grid-cols-1 gap-x-6 gap-y-3 @md:grid-cols-2">
                        {catalog.map((s) => (
                            <div key={s.id} className="flex items-center gap-2">
                                <BookOpen className="size-4 shrink-0 text-muted-foreground" />
                                <span className="min-w-0 flex-1">{s.name}</span>
                                {assigned.has(s.id) && (
                                    <Check aria-label={t('selected')} className="size-4 shrink-0 text-info" />
                                )}
                            </div>
                        ))}
                        {!catalog.length && (
                            <span className="text-muted-foreground">
                                {t(data.skills.length ? 'noMatches' : 'noOptions')}
                            </span>
                        )}
                    </div>
                    <Hint>{t('skillsCatalogHint')}</Hint>
                </Group>
            )}
        </>
    )
}
