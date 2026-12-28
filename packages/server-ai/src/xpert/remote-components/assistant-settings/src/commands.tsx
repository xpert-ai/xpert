import { useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import {
    Badge,
    Button,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    Checkbox,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    Input,
    Label,
    Separator,
    Switch,
    Textarea
} from '@xpert-ai/shadcn-ui'
import {
    ArrowDown,
    ArrowUp,
    CircleAlert,
    Lightbulb,
    MessageSquare,
    Plus,
    Save,
    Terminal,
    Trash2
} from '@/icons/hugeicons'
import { action, load } from './model'
import { useText } from './i18n'

const textValue = z
    .union([z.string(), z.object({ en_US: z.string().optional(), zh_Hans: z.string().optional() }).passthrough()])
    .nullish()

const entrySchema = z
    .object({
        source: z.enum(['xpert', 'workspace_prompt_workflow', 'skill']),
        enabled: z.boolean().optional(),
        order: z.number().optional(),
        priority: z.enum(['normal', 'preferred']).optional(),
        workflowId: z.string().optional(),
        skillCommandName: z.string().optional(),
        name: z.string().optional(),
        label: z.string().optional(),
        description: z.string().optional(),
        template: z.string().optional()
    })
    .passthrough()

const profileSchema = z.object({
    version: z.literal(1),
    enabled: z.boolean().optional(),
    commands: z.array(entrySchema).optional()
})

const workflowSchema = z.object({
    id: z.string(),
    name: z.string(),
    label: textValue,
    description: textValue,
    template: z.string()
})

const skillSchema = z.object({
    id: z.string(),
    name: textValue,
    commands: z.array(z.unknown())
})

const dataSchema = z.object({
    profile: profileSchema,
    runtime: z.object({ hasProfile: z.boolean() }),
    workflows: z.array(workflowSchema),
    skills: z.array(skillSchema)
})

type Entry = z.infer<typeof entrySchema>
type Profile = z.infer<typeof profileSchema>
type Workflow = z.infer<typeof workflowSchema>
type Skill = z.infer<typeof skillSchema>
type SkillCommand = {
    skillId: string
    skillLabel: string
    name: string
    label?: string
    description?: string
}

const skillCommandSchema = z
    .object({
        name: z.string().min(1),
        label: textValue,
        description: textValue,
        action: z.object({ type: z.string() }).optional()
    })
    .passthrough()

const BUILTIN_COMMANDS = new Set([
    'help',
    'clear',
    'plan',
    'skills',
    'plugins',
    'subagents',
    'model',
    'effort',
    'status',
    'mention'
])

function displayText(value: z.infer<typeof textValue>, fallback = '') {
    if (typeof value === 'string') return value
    return value?.zh_Hans || value?.en_US || fallback
}

function sourceLabel(source: Entry['source'], t: ReturnType<typeof useText>['t']) {
    if (source === 'workspace_prompt_workflow') return t('commands.workflowSource')
    if (source === 'skill') return t('commands.skillSource')
    return t('commands.localSource')
}

function iconFor(source: Entry['source']) {
    if (source === 'workspace_prompt_workflow') return MessageSquare
    if (source === 'skill') return Lightbulb
    return Terminal
}

export function Commands({ onDirty }: { onDirty: (dirty: boolean) => void }) {
    const { t } = useText()
    const [data, setData] = useState<z.infer<typeof dataSchema>>()
    const [profile, setProfile] = useState<Profile>({ version: 1, commands: [] })
    const [draft, setDraft] = useState({ name: '', label: '', description: '', template: '' })
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [localOpen, setLocalOpen] = useState(false)

    const loadData = async () => {
        setLoading(true)
        setError('')
        try {
            const next = await load('commands', dataSchema)
            setData(next)
            setProfile(next.profile)
            onDirty(false)
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : t('loadFailed'))
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        void loadData()
    }, [])

    const workflows = data?.workflows ?? []
    const skillCommands = useMemo<SkillCommand[]>(
        () =>
            (data?.skills ?? []).flatMap((skill) => {
                const skillLabel = displayText(skill.name, skill.id)
                return skill.commands.flatMap((raw) => {
                    const parsed = skillCommandSchema.safeParse(raw)
                    if (!parsed.success || parsed.data.action?.type !== 'submit_prompt') return []
                    return [
                        {
                            skillId: skill.id,
                            skillLabel,
                            name: parsed.data.name,
                            label: displayText(parsed.data.label) || undefined,
                            description: displayText(parsed.data.description) || undefined
                        }
                    ]
                })
            }),
        [data]
    )
    const entries = profile.commands ?? []
    const configured = profile.enabled === true || data?.runtime.hasProfile === true

    const defaultEntries = () => [
        ...workflows.map((workflow, order) => ({
            source: 'workspace_prompt_workflow' as const,
            workflowId: workflow.id,
            enabled: true,
            order
        })),
        ...skillCommands.map((command, index) => ({
            source: 'skill' as const,
            skillCommandName: command.name,
            name: command.name,
            label: command.label,
            enabled: true,
            order: workflows.length + index
        }))
    ]

    const editableEntries = () => (configured ? [...entries] : defaultEntries())

    const updateEntries = (update: (items: Entry[]) => Entry[]) => {
        const next = update(editableEntries()).map((entry, order) => ({ ...entry, order }))
        setProfile((current) => ({ ...current, version: 1, enabled: true, commands: next }))
        setNotice('')
        onDirty(true)
    }

    const findWorkflowEntry = (workflow: Workflow) =>
        entries.find((entry) => entry.source === 'workspace_prompt_workflow' && entry.workflowId === workflow.id)
    const findSkillEntry = (command: SkillCommand) =>
        entries.find((entry) => entry.source === 'skill' && (entry.skillCommandName ?? entry.name) === command.name)

    const toggleWorkflow = (workflow: Workflow, enabled: boolean) =>
        updateEntries((items) => {
            const index = items.findIndex(
                (entry) => entry.source === 'workspace_prompt_workflow' && entry.workflowId === workflow.id
            )
            if (index >= 0) {
                items[index] = { ...items[index], enabled }
                return items
            }
            return [...items, { source: 'workspace_prompt_workflow', workflowId: workflow.id, enabled }]
        })

    const toggleSkill = (command: SkillCommand, enabled: boolean) =>
        updateEntries((items) => {
            const index = items.findIndex(
                (entry) => entry.source === 'skill' && (entry.skillCommandName ?? entry.name) === command.name
            )
            if (index >= 0) {
                items[index] = { ...items[index], enabled }
                return items
            }
            return [
                ...items,
                {
                    source: 'skill',
                    skillCommandName: command.name,
                    name: command.name,
                    label: command.label,
                    enabled
                }
            ]
        })

    const updateEntry = (index: number, patch: Partial<Entry>) =>
        updateEntries((items) => {
            items[index] = { ...items[index], ...patch }
            return items
        })

    const removeEntry = (index: number) => updateEntries((items) => items.filter((_, itemIndex) => itemIndex !== index))

    const moveEntry = (index: number, direction: -1 | 1) =>
        updateEntries((items) => {
            const nextIndex = index + direction
            if (nextIndex < 0 || nextIndex >= items.length) return items
            const current = items[index]
            items[index] = items[nextIndex]
            items[nextIndex] = current
            return items
        })

    const addLocalCommand = () => {
        if (!draft.name.trim() || !draft.template.trim()) {
            setError(t('commands.required'))
            return
        }
        updateEntries((items) => [
            ...items,
            {
                source: 'xpert',
                enabled: true,
                name: draft.name.trim(),
                label: draft.label.trim() || undefined,
                description: draft.description.trim() || undefined,
                category: 'prompt_workflow',
                template: draft.template.trim()
            }
        ])
        setDraft({ name: '', label: '', description: '', template: '' })
        setError('')
        setLocalOpen(false)
    }

    const conflicts = entries
        .filter((entry) => entry.enabled !== false)
        .reduce<string[]>((result, entry, index, current) => {
            const name =
                entry.name || entry.skillCommandName || workflows.find((item) => item.id === entry.workflowId)?.name
            if (!name) return result
            if (BUILTIN_COMMANDS.has(name)) result.push(`/${name}`)
            if (
                current.findIndex(
                    (item) =>
                        (item.name ||
                            item.skillCommandName ||
                            workflows.find((w) => w.id === item.workflowId)?.name) === name
                ) !== index
            )
                result.push(`/${name}`)
            return result
        }, [])

    const save = async () => {
        setSaving(true)
        setError('')
        setNotice('')
        try {
            await action('commands', {
                ...profile,
                version: 1,
                enabled: true,
                commands: entries.map((entry, order) => ({ ...entry, order }))
            })
            await loadData()
            setNotice(t('commands.saved'))
        } catch (reason) {
            const code = reason instanceof Error ? reason.message : 'failed'
            setError(code === 'invalid' ? t('commands.required') : t('unknownOutcome'))
        } finally {
            setSaving(false)
        }
    }

    if (loading)
        return (
            <div className="grid gap-3">
                <div className="h-20 animate-pulse rounded-xl bg-muted" />
                <div className="h-44 animate-pulse rounded-xl bg-muted" />
            </div>
        )
    if (error && !data)
        return (
            <Card>
                <CardContent className="grid gap-3 p-6">
                    <div role="alert" className="text-destructive">
                        {error}
                    </div>
                    <Button variant="outline" onClick={() => void loadData()}>
                        {t('retry')}
                    </Button>
                </CardContent>
            </Card>
        )

    const displayName = (entry: Entry) => {
        if (entry.source === 'workspace_prompt_workflow')
            return (
                entry.name ||
                workflows.find((workflow) => workflow.id === entry.workflowId)?.name ||
                entry.workflowId ||
                t('commands.workflowFallback')
            )
        return entry.name || entry.skillCommandName || t('commands.commandFallback')
    }
    const displayDescription = (entry: Entry) => {
        if (entry.source === 'workspace_prompt_workflow') {
            const workflow = workflows.find((item) => item.id === entry.workflowId)
            return entry.description || displayText(workflow?.description) || workflow?.template || ''
        }
        if (entry.source === 'skill') {
            const command = skillCommands.find((item) => item.name === (entry.skillCommandName ?? entry.name))
            return entry.description || command?.description || command?.skillLabel || ''
        }
        return entry.description || entry.template || ''
    }

    return (
        <div className="grid min-w-0 gap-6">
            {conflicts.length > 0 && (
                <div
                    role="alert"
                    className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm"
                >
                    <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                    <div className="grid gap-1">
                        <span className="font-medium">{t('commands.conflict')}</span>
                        <span className="text-muted-foreground">{conflicts.join(', ')}</span>
                    </div>
                </div>
            )}
            {!configured && (
                <div className="rounded-xl border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
                    {t('commands.workspaceHint')}
                </div>
            )}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Terminal className="size-5 text-info" />
                        {t('commands.enabledCommands')}
                    </CardTitle>
                    <CardDescription>{t('commands.description')}</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-3">
                    {entries.length === 0 ? (
                        <div className="grid justify-items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                            <Terminal className="size-6" />
                            {t('commands.noCommands')}
                        </div>
                    ) : (
                        entries.map((entry, index) => {
                            const Icon = iconFor(entry.source)
                            return (
                                <Card
                                    key={`${entry.source}-${entry.workflowId ?? entry.skillCommandName ?? entry.name ?? index}`}
                                    className="border bg-muted/20 shadow-none"
                                >
                                    <CardContent className="grid gap-4 p-4">
                                        <div className="flex min-w-0 items-start gap-3">
                                            <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-info/10 text-info">
                                                <Icon className="size-4" />
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="truncate font-medium">/{displayName(entry)}</span>
                                                    <Badge variant="secondary">{sourceLabel(entry.source, t)}</Badge>
                                                </div>
                                                <div className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                                                    {displayDescription(entry)}
                                                </div>
                                            </div>
                                            <div className="flex shrink-0 items-center gap-1">
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    aria-label={t('moveUp')}
                                                    disabled={index === 0}
                                                    onClick={() => moveEntry(index, -1)}
                                                >
                                                    <ArrowUp />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    aria-label={t('moveDown')}
                                                    disabled={index === entries.length - 1}
                                                    onClick={() => moveEntry(index, 1)}
                                                >
                                                    <ArrowDown />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    aria-label={t('remove')}
                                                    onClick={() => removeEntry(index)}
                                                >
                                                    <Trash2 />
                                                </Button>
                                            </div>
                                        </div>
                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <Label className="flex items-center gap-2">
                                                <Switch
                                                    checked={entry.enabled !== false}
                                                    onCheckedChange={(checked) =>
                                                        updateEntry(index, { enabled: checked })
                                                    }
                                                />
                                                {t('commands.enabled')}
                                            </Label>
                                            {entry.source === 'skill' && (
                                                <Label className="flex items-center gap-2">
                                                    <Switch
                                                        checked={entry.priority === 'preferred'}
                                                        onCheckedChange={(checked) =>
                                                            updateEntry(index, {
                                                                priority: checked ? 'preferred' : 'normal'
                                                            })
                                                        }
                                                    />
                                                    {t('commands.preferred')}
                                                </Label>
                                            )}
                                        </div>
                                        {entry.source !== 'skill' && (
                                            <div className="grid gap-3">
                                                <div className="grid gap-2">
                                                    <Label>{t('commands.overrideName')}</Label>
                                                    <Input
                                                        value={entry.name ?? ''}
                                                        onChange={(event) =>
                                                            updateEntry(index, { name: event.target.value })
                                                        }
                                                    />
                                                </div>
                                                <div className="grid gap-2">
                                                    <Label>{t('commands.overrideLabel')}</Label>
                                                    <Input
                                                        value={entry.label ?? ''}
                                                        onChange={(event) =>
                                                            updateEntry(index, { label: event.target.value })
                                                        }
                                                    />
                                                </div>
                                                <div className="grid gap-2">
                                                    <Label>{t('commands.overrideTemplate')}</Label>
                                                    <Textarea
                                                        value={entry.template ?? ''}
                                                        onChange={(event) =>
                                                            updateEntry(index, { template: event.target.value })
                                                        }
                                                        rows={3}
                                                    />
                                                </div>
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            )
                        })
                    )}
                </CardContent>
            </Card>
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <MessageSquare className="size-5 text-info" />
                        {t('commands.workspaceWorkflows')}
                    </CardTitle>
                    <CardDescription>{t('commands.workspaceHint')}</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-2">
                    {workflows.length === 0 ? (
                        <div className="text-sm text-muted-foreground">{t('commands.noWorkflows')}</div>
                    ) : (
                        workflows.map((workflow) => {
                            const entry = findWorkflowEntry(workflow)
                            return (
                                <Label key={workflow.id} className="flex items-start gap-3 rounded-lg border px-3 py-3">
                                    <Checkbox
                                        checked={configured ? entry?.enabled !== false : true}
                                        onCheckedChange={(checked) => toggleWorkflow(workflow, checked === true)}
                                    />
                                    <span className="grid min-w-0 gap-1">
                                        <span className="truncate font-medium">/{entry?.name || workflow.name}</span>
                                        <span className="line-clamp-2 text-sm text-muted-foreground">
                                            {entry?.description ||
                                                displayText(workflow.description) ||
                                                workflow.template}
                                        </span>
                                    </span>
                                </Label>
                            )
                        })
                    )}
                </CardContent>
            </Card>
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Lightbulb className="size-5 text-info" />
                        {t('commands.skillCommands')}
                    </CardTitle>
                    <CardDescription>{t('commands.skillHint')}</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-2">
                    {skillCommands.length === 0 ? (
                        <div className="text-sm text-muted-foreground">{t('commands.noSkills')}</div>
                    ) : (
                        skillCommands.map((command) => {
                            const entry = findSkillEntry(command)
                            return (
                                <Label
                                    key={`${command.skillId}-${command.name}`}
                                    className="flex items-start gap-3 rounded-lg border px-3 py-3"
                                >
                                    <Checkbox
                                        checked={configured ? entry?.enabled === true : true}
                                        onCheckedChange={(checked) => toggleSkill(command, checked === true)}
                                    />
                                    <span className="grid min-w-0 gap-1">
                                        <span className="truncate font-medium">/{command.name}</span>
                                        <span className="truncate text-sm text-muted-foreground">
                                            {command.description || command.skillLabel}
                                        </span>
                                    </span>
                                </Label>
                            )
                        })
                    )}
                </CardContent>
            </Card>
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Plus className="size-5 text-info" />
                        {t('commands.local')}
                    </CardTitle>
                    <CardDescription>{t('commands.localHint')}</CardDescription>
                </CardHeader>
                <CardContent className="flex items-center justify-between gap-4">
                    <p className="text-sm text-muted-foreground">{t('commands.localHint')}</p>
                    <Button variant="outline" className="shrink-0" onClick={() => setLocalOpen(true)}>
                        <Plus />
                        {t('commands.add')}
                    </Button>
                </CardContent>
            </Card>
            <Dialog open={localOpen} onOpenChange={setLocalOpen}>
                <DialogContent className="sm:max-w-xl">
                    <DialogHeader>
                        <DialogTitle>{t('commands.local')}</DialogTitle>
                        <DialogDescription>{t('commands.localHint')}</DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 py-2">
                        <div className="grid gap-2 sm:grid-cols-2">
                            <div className="grid gap-2">
                                <Label htmlFor="local-command-name">{t('commands.name')}</Label>
                                <Input
                                    id="local-command-name"
                                    value={draft.name}
                                    onChange={(event) =>
                                        setDraft((current) => ({ ...current, name: event.target.value }))
                                    }
                                    autoFocus
                                />
                            </div>
                            <div className="grid gap-2">
                                <Label htmlFor="local-command-label">{t('commands.label')}</Label>
                                <Input
                                    id="local-command-label"
                                    value={draft.label}
                                    onChange={(event) =>
                                        setDraft((current) => ({ ...current, label: event.target.value }))
                                    }
                                />
                            </div>
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="local-command-description">{t('commands.descriptionField')}</Label>
                            <Input
                                id="local-command-description"
                                value={draft.description}
                                onChange={(event) =>
                                    setDraft((current) => ({ ...current, description: event.target.value }))
                                }
                            />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="local-command-template">{t('commands.template')}</Label>
                            <Textarea
                                id="local-command-template"
                                value={draft.template}
                                onChange={(event) =>
                                    setDraft((current) => ({ ...current, template: event.target.value }))
                                }
                                rows={5}
                            />
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setLocalOpen(false)}>
                            {t('cancel')}
                        </Button>
                        <Button onClick={addLocalCommand}>
                            <Plus />
                            {t('commands.add')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <Separator />
            <div className="flex flex-wrap items-center justify-end gap-3">
                {(error || notice) && (
                    <div
                        role={error ? 'alert' : 'status'}
                        className={error ? 'mr-auto text-sm text-destructive' : 'mr-auto text-sm text-muted-foreground'}
                    >
                        {error || notice}
                    </div>
                )}
                <Button data-save-editor disabled={saving} onClick={() => void save()}>
                    <Save />
                    {saving ? t('working') : t('commands.save')}
                </Button>
            </div>
        </div>
    )
}
