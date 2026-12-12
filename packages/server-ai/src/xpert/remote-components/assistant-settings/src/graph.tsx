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
    Pencil,
    BookOpen,
    ListOrdered,
    Puzzle,
    Check,
    Workflow
} from '@/icons/hugeicons'
import { z } from 'zod'
import { action, label, model, move } from './model'
import { Checks, Choice, Empty, Field, Find, Group, Hint, Pending, Sort, Text, Toggle, useData } from './ui'
import { useText } from './i18n'
import { ModelPicker } from './models'
import { Dynamic, items, schema, selectedSkillIds, type Options } from './dynamic'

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
    required: z.boolean(),
    disableMessageHistory: z.boolean(),
    copilotModel: model.nullable(),
    middlewares: z.array(middleware)
})
const listing = z.object({
    agents: z.array(agent),
    skills: items,
    attached: z.array(z.object({ key: z.string(), title: z.string(), parentKey: z.string().optional() })),
    experts: z.array(z.object({ id: z.string(), title: z.string() })),
    providers: z.array(z.object({ name: z.string(), skills: z.boolean(), label, schema }))
})
type Listing = z.output<typeof listing>
type Agent = z.output<typeof agent>
type Middleware = z.output<typeof middleware>
const preview = z.object({
    tools: z.array(z.object({ name: z.string(), title: label })),
    variables: z.array(z.string())
})
export type Write = (op: () => Promise<void>) => void
export type GraphProps = {
    commit: (change: object) => void
    dirty: (flag: boolean) => void
    run: Write
    open: (target: string, id?: string) => void
}

function AgentEditor({
    draft,
    edit,
    agents,
    commit
}: {
    draft: Agent
    edit: (agent: Agent) => void
    agents: Agent[]
    commit: GraphProps['commit']
}) {
    const { t } = useText()
    const { key, parentKey, title, prompt, description, disableMessageHistory, required, copilotModel } = draft
    const excluded = new Set([key])
    for (let i = 0; i < agents.length; i++)
        for (const a of agents) if (a.parentKey && excluded.has(a.parentKey)) excluded.add(a.key)
    return (
        <Group title={t('editSubagent')}>
            <Choice
                title={t('parent')}
                value={parentKey}
                options={agents.filter((a) => !excluded.has(a.key)).map((a) => [a.key, a.title])}
                set={(parentKey) => edit({ ...draft, parentKey })}
            />
            <Text title={t('name')} value={title} set={(title) => edit({ ...draft, title })} />
            <Text title={t('description')} value={description} set={(description) => edit({ ...draft, description })} />
            <Text area title={t('instructions')} value={prompt} set={(prompt) => edit({ ...draft, prompt })} />
            <ModelPicker
                title={t('model')}
                inherit
                value={copilotModel}
                set={(copilotModel) => edit({ ...draft, copilotModel })}
            />
            <Toggle
                title={t('independentContext')}
                value={disableMessageHistory}
                set={(disableMessageHistory) => edit({ ...draft, disableMessageHistory })}
            />
            <Toggle title={t('alwaysAvailable')} value={required} set={(required) => edit({ ...draft, required })} />
            <Button
                data-save-editor
                disabled={!parentKey || !title.trim()}
                onClick={() =>
                    commit({
                        kind: 'subagent',
                        key: key || undefined,
                        value: { parentKey, title, prompt, description, required, disableMessageHistory, copilotModel }
                    })
                }
            >
                {t('saveToDraft')}
            </Button>
        </Group>
    )
}

function MiddlewareEditor({
    item,
    owner,
    edit,
    data,
    commit,
    run
}: {
    item: Middleware
    owner: string
    edit: (m: Middleware) => void
    data: Listing
    commit: GraphProps['commit']
    run: Write
}) {
    const { t, local } = useText()
    const [tools, setTools] = useState<z.output<typeof preview>>()
    const { provider, key, title, required, options } = item
    const info = data.providers.find((p) => p.name === provider)
    const update = (options: Options) => edit({ ...item, options })
    return (
        <Group title={local(info?.label, provider)}>
            {item.shared && (
                <p role="status" className="text-muted-foreground">
                    {t('sharedNodeHint')}
                </p>
            )}
            <Text title={t('name')} value={title ?? ''} set={(title) => edit({ ...item, title })} />
            <Toggle title={t('required')} value={required} set={(required) => edit({ ...item, required })} />
            <Dynamic
                definition={info?.schema}
                values={options}
                set={update}
                skills={data.skills}
                variables={tools?.variables}
                tools={data.agents
                    .filter((a) => a.key === owner)
                    .flatMap((a) => [
                        ...a.toolNames,
                        ...a.middlewares.flatMap((m) => Object.keys(m.tools).filter((name) => m.tools[name]))
                    ])}
            />
            <Button
                variant="outline"
                onClick={() => run(async () => setTools(preview.parse(await action('tools', { provider, options }))))}
            >
                {t('loadTools')}
            </Button>
            {tools && (
                <Field title={t('enabledTools')}>
                    <Checks
                        items={tools.tools.map((m) => [m.name, local(m.title, m.name)])}
                        value={tools.tools.filter((m) => item.tools[m.name] !== false).map((m) => m.name)}
                        set={(ids) =>
                            edit({
                                ...item,
                                tools: Object.fromEntries(tools.tools.map((m) => [m.name, ids.includes(m.name)]))
                            })
                        }
                    />
                    <p className="text-muted-foreground">{tools.variables.join(' · ')}</p>
                </Field>
            )}
            <Button
                data-save-editor
                disabled={!title?.trim() || !info}
                onClick={() =>
                    commit({
                        kind: 'middleware',
                        agentKey: owner,
                        key,
                        provider,
                        title,
                        required,
                        options,
                        tools: item.tools
                    })
                }
            >
                {t('saveToDraft')}
            </Button>
        </Group>
    )
}

export function Graph({ section, ...props }: GraphProps & { section: string }) {
    const state = useData(section, listing)
    const { t, local } = useText()
    const [owner, setOwner] = useState('')
    const [query, search] = useState('')
    const [agentDraft, setAgent] = useState<Agent>()
    const [node, setNode] = useState<Middleware>()
    const [provider, choose] = useState('')
    const data = state.data
    if (!data) return <Pending state={state} />
    const { agents, attached, experts, providers } = data
    const primary = agents.find((a) => a.primary)
    const current = agents.find((a) => a.key === owner) ?? primary
    if (!current) return <p>{t('primaryAgentRequired')}</p>
    const agentKey = current.key
    const selector = (
        <Choice
            title={t('callingAgent')}
            value={agentKey}
            options={agents.map((a) => [a.key, a.title])}
            set={setOwner}
        />
    )
    const studio = (id?: string) => (
        <Button size="sm" variant="ghost" onClick={() => props.open('studio', id)}>
            <ExternalLink />
            {t('studio')}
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
                                        {studio(a.key)}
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
    const cancel = (
        <Button
            variant="outline"
            onClick={() => {
                setAgent(undefined)
                setNode(undefined)
                props.dirty(false)
            }}
        >
            {t('cancelEditing')}
        </Button>
    )
    if (section === 'subagents') {
        const edit = (a: Agent) => {
            props.dirty(true)
            setAgent(a)
        }
        return agentDraft ? (
            <>
                <AgentEditor draft={agentDraft} edit={edit} agents={agents} commit={props.commit} />
                {cancel}
            </>
        ) : (
            <>
                <Group
                    title={t('team')}
                    icon={Network}
                    action={
                        <Button
                            onClick={() =>
                                edit({
                                    key: '',
                                    title: '',
                                    description: '',
                                    prompt: '',
                                    primary: false,
                                    required: true,
                                    parentKey: agentKey,
                                    disableMessageHistory: false,
                                    copilotModel: null,
                                    middlewares: [],
                                    toolNames: []
                                })
                            }
                        >
                            <Plus />
                            {t('addSubagent')}
                        </Button>
                    }
                >
                    {agents.length === 1 && <Empty icon={Network}>{t('noSubagents')}</Empty>}
                    <div className="grid grid-cols-1 divide-y">
                        {agents
                            .filter((a) => !a.primary)
                            .map((a) => {
                                const parent = agents.find((p) => p.key === a.parentKey)
                                return (
                                    <div key={a.key} className="flex items-start gap-3 py-5 first:pt-0 last:pb-0">
                                        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted">
                                            <Bot className="size-5 text-foreground/80" />
                                        </span>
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
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            aria-label={t('edit') + ' · ' + a.title}
                                            onClick={() => edit(a)}
                                        >
                                            <Pencil />
                                            <span className="hidden @sm:inline">{t('edit')}</span>
                                        </Button>
                                    </div>
                                )
                            })}
                    </div>
                </Group>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
                    <span>{t('canvasHint')}</span>
                    {studio()}
                </div>
            </>
        )
    }
    const edit = (m: Middleware) => {
        props.dirty(true)
        setNode(m)
    }
    if (node)
        return (
            <>
                <MiddlewareEditor
                    item={node}
                    owner={agentKey}
                    edit={edit}
                    data={data}
                    commit={props.commit}
                    run={props.run}
                />
                {cancel}
            </>
        )
    const skills = section === 'skills'
    const list = current.middlewares
    const available = providers.filter((p) => p.skills === skills)
    const visible = list.filter((m) => !!providers.find((p) => p.name === m.provider)?.skills === skills)
    const selected = skills ? available[0] : available.find((p) => p.name === provider)
    const add = (
        <Button
            disabled={!selected}
            onClick={() =>
                selected &&
                edit({
                    title: local(selected.label, selected.name),
                    provider: selected.name,
                    required: true,
                    options: {},
                    tools: {}
                })
            }
        >
            <Plus />
            {t('add')}
        </Button>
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
        const editLabel = t(skills ? 'manageSkills' : 'editMiddleware')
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
                        <Button
                            variant="outline"
                            size="sm"
                            title={editLabel}
                            aria-label={editLabel + ' · ' + title}
                            onClick={() => edit(m)}
                        >
                            <Pencil />
                            <span className="hidden @md:inline">{skills ? editLabel : t('edit')}</span>
                        </Button>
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
                action={skills && !visible.length ? add : undefined}
            >
                {rows.length ? (
                    <div className="grid grid-cols-1 divide-y">{rows}</div>
                ) : (
                    <Empty icon={skills ? BookOpen : Puzzle}>{t('noConfiguration')}</Empty>
                )}
                {!skills && visible.length < list.length && <Hint>{t('completeOrder')}</Hint>}
            </Group>
            {skills ? (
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
            ) : (
                <Group title={t('addMiddleware')} icon={Workflow}>
                    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
                        <Choice
                            title={t('provider')}
                            value={provider}
                            set={choose}
                            options={available.map((p) => [p.name, local(p.label, p.name)])}
                        />
                        {add}
                    </div>
                </Group>
            )}
        </>
    )
}
