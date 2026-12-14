import { useState } from 'react'
import {
    resolveSchemaForm,
    type SchemaFormValues,
    Badge,
    Button,
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
    Input
} from '@xpert-ai/shadcn-ui'
import {
    BookOpen,
    ChevronDown,
    ChevronRight,
    Pencil,
    Plus,
    Puzzle,
    Settings2,
    Workflow,
    Wrench
} from '@/icons/hugeicons'
import { z } from 'zod'
import { SettingsSchemaForm } from './dynamic'
import { EditorDialog } from './editor-dialog'
import type { Agent, GraphProps, Listing, Middleware, Provider } from './graph'
import { useText } from './i18n'
import { action, label } from './model'
import { Checks, Empty, Field, Find, Hint, Toggle } from './ui'

const preview = z.object({
    tools: z.array(z.object({ name: z.string(), title: label })),
    variables: z.array(z.string())
})

function ProviderPicker({
    providers,
    query,
    search,
    select
}: {
    providers: Provider[]
    query: string
    search: (query: string) => void
    select: (provider: Provider) => void
}) {
    const { t, local } = useText()
    const term = query.trim().toLowerCase()
    const results = providers.filter((p) =>
        [p.name, local(p.label), local(p.description)].some((v) => v.toLowerCase().includes(term))
    )
    return (
        <>
            <Find autoFocus title={t('searchMiddleware')} query={query} set={search} />
            <div
                className={`-mx-1 grid max-h-[min(28rem,55dvh)] grid-cols-1 content-start gap-1 overflow-y-auto p-1 ${providers.length > 5 ? 'h-[min(28rem,55dvh)]' : ''}`}
            >
                {results.map((p) => {
                    const title = local(p.label, p.name)
                    const description = local(p.description)
                    return (
                        <Button
                            key={p.name}
                            variant="ghost"
                            aria-label={title}
                            className="group h-auto min-w-0 justify-start gap-3 rounded-xl py-3 text-left whitespace-normal"
                            onClick={() => select(p)}
                        >
                            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground group-hover:bg-background group-hover:text-info">
                                <Puzzle className="size-5" />
                            </span>
                            <span className="grid min-w-0 flex-1 gap-1">
                                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                    <span className="font-semibold">{title}</span>
                                    {p.name !== title && (
                                        <span className="text-xs font-normal text-muted-foreground">{p.name}</span>
                                    )}
                                </span>
                                {description && (
                                    <span
                                        className="line-clamp-2 text-xs leading-relaxed font-normal text-muted-foreground"
                                        title={description}
                                    >
                                        {description}
                                    </span>
                                )}
                            </span>
                            <ChevronRight className="text-muted-foreground" />
                        </Button>
                    )
                })}
                {!results.length && <Empty icon={Puzzle}>{t(providers.length ? 'noMatches' : 'noOptions')}</Empty>}
            </div>
        </>
    )
}

type FormProps = {
    item: Middleware
    info: Provider
    owner: Agent
    catalog: Listing['skills']
    edit: (item: Middleware) => void
    run: GraphProps['run']
    context: SchemaFormValues
    form: ReturnType<typeof resolveSchemaForm>
}

function MiddlewareForm({ item, info, owner, catalog, edit, run, context, form }: FormProps) {
    const { t, local } = useText()
    const [tools, setTools] = useState<z.output<typeof preview>>()
    const [failed, setFailed] = useState(false)
    const { provider, options } = item
    async function loadTools() {
        setFailed(false)
        try {
            setTools(preview.parse(await action('tools', { provider, options: form.values })))
        } catch {
            setTools(undefined)
            setFailed(true)
        }
    }
    const dynamic = {
        definition: info.schema,
        context,
        values: options,
        set: (options: SchemaFormValues) => edit({ ...item, options }),
        skills: catalog,
        variables: tools?.variables,
        tools: [
            ...owner.toolNames,
            ...owner.middlewares.flatMap((m) => Object.keys(m.tools).filter((name) => m.tools[name]))
        ]
    }
    const config = (
        <>
            <div className="grid grid-cols-1 items-end gap-3 @md:grid-cols-[minmax(0,1fr)_auto] @md:gap-6">
                <Field title={t('name')}>
                    <Input
                        className="h-9"
                        required
                        maxLength={256}
                        autoFocus={!info.skills}
                        aria-label={t('name')}
                        value={item.title ?? ''}
                        onChange={(event) => edit({ ...item, title: event.target.value })}
                    />
                </Field>
                <Toggle title={t('required')} value={item.required} set={(required) => edit({ ...item, required })} />
            </div>
            <SettingsSchemaForm
                {...dynamic}
                include={info.skills ? (field) => field['x-ui']?.component !== 'skills-select' : undefined}
            />
            <div className="grid grid-cols-1 gap-3 border-t pt-4">
                <Button
                    variant="outline"
                    className="justify-self-start"
                    disabled={!form.valid}
                    onClick={() => run(loadTools)}
                >
                    <Wrench />
                    {t('loadTools')}
                </Button>
                {failed && (
                    <p role="alert" className="text-sm text-destructive">
                        {t('loadFailed')}
                    </p>
                )}
                {tools && (
                    <>
                        <Field title={t('enabledTools')}>
                            <Checks
                                items={tools.tools.map((m) => [m.name, local(m.title, m.name)])}
                                value={tools.tools.filter((m) => item.tools[m.name] !== false).map((m) => m.name)}
                                set={(ids) =>
                                    edit({
                                        ...item,
                                        tools: Object.fromEntries(
                                            tools.tools.map((m) => [m.name, ids.includes(m.name)])
                                        )
                                    })
                                }
                            />
                        </Field>
                        {!!tools.variables.length && (
                            <Field title={t('availableVariables')}>
                                <div className="flex flex-wrap gap-1.5">
                                    {tools.variables.map((name) => (
                                        <Badge variant="secondary" className="max-w-full whitespace-normal" key={name}>
                                            {name}
                                        </Badge>
                                    ))}
                                </div>
                            </Field>
                        )}
                    </>
                )}
            </div>
        </>
    )
    return (
        <>
            {item.shared && <Hint>{t('sharedNodeHint')}</Hint>}
            {info.skills ? (
                <>
                    <SettingsSchemaForm
                        {...dynamic}
                        include={(field) => field['x-ui']?.component === 'skills-select'}
                    />
                    <Collapsible defaultOpen={!form.valid} className="border-t pt-3">
                        <CollapsibleTrigger asChild>
                            <Button variant="ghost" className="group h-9 w-full justify-start">
                                <Settings2 />
                                {t('advancedSettings')}
                                <ChevronDown className="ml-auto text-muted-foreground transition-transform group-aria-expanded:rotate-180" />
                            </Button>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                            <div className="grid grid-cols-1 gap-4 pt-4">{config}</div>
                        </CollapsibleContent>
                    </Collapsible>
                </>
            ) : (
                <>
                    <div className="flex items-start gap-3 rounded-xl bg-muted/60 p-3">
                        <Puzzle className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                        <div className="grid min-w-0 gap-1">
                            <span className="font-semibold">{local(info.label, provider)}</span>
                            {info.description && (
                                <p className="text-xs leading-relaxed text-muted-foreground">
                                    {local(info.description)}
                                </p>
                            )}
                        </div>
                    </div>
                    {config}
                </>
            )}
        </>
    )
}

type Props = Pick<GraphProps, 'commit' | 'dirty' | 'run' | 'xpertId'> & {
    owner: Agent
    providers: Provider[]
    catalog: Listing['skills']
    skills: boolean
    item?: Middleware
    busy: boolean
    error: string
}

export function MiddlewareDialog({
    xpertId,
    owner,
    providers,
    catalog,
    skills,
    item,
    busy,
    error,
    commit,
    dirty,
    run
}: Props) {
    const { t, local } = useText()
    const [open, setOpen] = useState(false)
    const [query, search] = useState('')
    const [draft, setDraft] = useState<Middleware>()
    const info = draft && providers.find((p) => p.name === draft.provider)
    const itemName =
        item && (item.title || local(providers.find((p) => p.name === item.provider)?.label, item.provider))
    const context = { xpertId, agentKey: owner.key, entity: draft }
    const form = resolveSchemaForm(info?.schema ?? {}, draft?.options ?? {}, context)
    const title = skills ? t(item ? 'manageSkills' : 'addSkills') : t(item ? 'editMiddleware' : 'addMiddleware')
    const initial = (p: Provider): Middleware => ({
        title: local(p.label, p.name),
        provider: p.name,
        required: true,
        options: {},
        tools: {}
    })
    const modified = (next: Middleware) => !!info && JSON.stringify(next) !== JSON.stringify(item ?? initial(info))
    const changed = !!draft && modified(draft)
    function edit(next: Middleware) {
        setDraft(next)
        dirty(modified(next))
    }
    function changeOpen(next: boolean) {
        setOpen(next)
        if (!next) search('')
        dirty(false)
        setDraft(next ? (item ?? (skills && providers.length ? initial(providers[0]) : undefined)) : undefined)
    }
    function save() {
        if (!draft || !form.valid || info?.schema === null) return
        const { key, provider, title, required, tools } = draft
        commit({ kind: 'middleware', agentKey: owner.key, key, provider, title, required, options: form.values, tools })
    }
    return (
        <EditorDialog
            open={open}
            onOpenChange={changeOpen}
            title={title}
            icon={skills ? BookOpen : Workflow}
            description={t('callingAgent') + ' · ' + owner.title}
            discardHint={t(skills ? 'discardSkillsHint' : 'discardMiddlewareHint')}
            modified={changed}
            busy={busy}
            error={error}
            onBack={draft && !item && !skills ? () => changeOpen(true) : undefined}
            onSave={draft ? save : undefined}
            canSave={!!info && info.schema !== null && form.valid && !!draft?.title?.trim() && (!item || changed)}
            trigger={
                item ? (
                    <Button variant="outline" size="sm" aria-label={title + ' · ' + itemName}>
                        <Pencil />
                        <span className="hidden @md:inline">{skills ? title : t('edit')}</span>
                    </Button>
                ) : (
                    <Button disabled={!providers.length}>
                        <Plus />
                        {title}
                    </Button>
                )
            }
        >
            {draft ? (
                info ? (
                    <MiddlewareForm
                        form={form}
                        context={context}
                        item={draft}
                        info={info}
                        owner={owner}
                        catalog={catalog}
                        edit={edit}
                        run={run}
                    />
                ) : (
                    <Hint>{t('unavailable')}</Hint>
                )
            ) : (
                <ProviderPicker
                    providers={providers}
                    query={query}
                    search={search}
                    select={(p) => setDraft(initial(p))}
                />
            )}
        </EditorDialog>
    )
}
