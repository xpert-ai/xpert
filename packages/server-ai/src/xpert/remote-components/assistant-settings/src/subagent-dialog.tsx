import { useId, useMemo, useState, type ReactNode } from 'react'
import { Button, Input, Label, Textarea } from '@xpert-ai/shadcn-ui'
import { Bot, Pencil, Plus } from '@/icons/hugeicons'
import { EditorDialog } from './editor-dialog'
import type { Agent, GraphProps } from './graph'
import { useText } from './i18n'
import { ModelPicker } from './models'
import { Toggle } from './ui'
import { AgentChoice } from './identity'

type Props = Pick<GraphProps, 'commit' | 'dirty'> & {
    agent?: Agent
    agents: Agent[]
    defaultParent: string
    busy: boolean
    error: string
}

function fields(agent: Agent | undefined, defaultParent: string) {
    return {
        title: agent?.title ?? '',
        parentKey: agent ? (agent.parentKey ?? '') : defaultParent,
        description: agent?.description ?? '',
        prompt: agent?.prompt ?? '',
        defaultModelRole: agent?.defaultModelRole,
        copilotModel: agent?.copilotModel ?? null,
        disableMessageHistory: agent?.disableMessageHistory ?? false,
        required: agent?.required ?? true
    }
}

function parentOptions(agents: Agent[], current?: Agent): Agent[] {
    const excluded = new Set<string>()
    if (current) {
        excluded.add(current.key)
        // Include descendants so reparenting cannot introduce a cycle.
        for (const key of excluded) {
            for (const agent of agents) {
                if (agent.parentKey === key) excluded.add(agent.key)
            }
        }
    }
    const group = current?.group
    return agents.filter((a) => !a.readonly && !excluded.has(a.key) && (!current || a.group === group))
}

export function SubagentDialog({ agents, agent, defaultParent, commit, dirty, busy, error }: Props) {
    const { t } = useText()

    const [draft, setDraft] = useState<ReturnType<typeof fields>>()
    const open = !!draft
    const parents = useMemo(() => (open ? parentOptions(agents, agent) : []), [open, agents, agent])
    const modified = (value: ReturnType<typeof fields>) =>
        JSON.stringify(value) !== JSON.stringify(fields(agent, defaultParent))

    function edit(value: ReturnType<typeof fields>) {
        setDraft(value)
        dirty(modified(value))
    }
    return (
        <EditorDialog
            open={open}
            onOpenChange={(next) => {
                setDraft(next ? fields(agent, defaultParent) : undefined)
                dirty(false)
            }}
            icon={Bot}
            title={t(agent ? 'editSubagent' : 'addSubagent')}
            description={t('subagentDraftHint')}
            discardHint={t('discardSubagentHint')}
            busy={busy}
            error={error}
            modified={!!draft && modified(draft)}
            canSave={
                !!draft && modified(draft) && !!draft.title.trim() && parents.some(({ key }) => key === draft.parentKey)
            }
            onSave={() => {
                if (!draft) return
                const { defaultModelRole, ...fields } = draft
                return commit({ kind: 'subagent', key: agent?.key, value: defaultModelRole ? draft : fields })
            }}
            trigger={
                agent ? (
                    <Button size="sm" variant="outline" aria-label={t('edit') + ' · ' + agent.title}>
                        <Pencil />
                        <span className="hidden @sm:inline">{t('edit')}</span>
                    </Button>
                ) : (
                    <Button>
                        <Plus />
                        {t('addSubagent')}
                    </Button>
                )
            }
        >
            {draft && (
                <>
                    <AgentFields
                        draft={draft}
                        edit={(v) => edit({ ...draft, ...v })}
                        parent={
                            <AgentChoice
                                title={t('parent')}
                                value={draft.parentKey}
                                agents={parents}
                                set={(parentKey) => edit({ ...draft, parentKey })}
                            />
                        }
                        availability={
                            <Toggle
                                title={t('alwaysAvailable')}
                                hint={t('alwaysAvailableHint')}
                                value={draft.required}
                                set={(required) => edit({ ...draft, required })}
                            />
                        }
                    />
                </>
            )}
        </EditorDialog>
    )
}

export type BasicFields = Omit<ReturnType<typeof fields>, 'parentKey' | 'required'>
export function AgentFields({
    draft,
    edit,
    parent,
    availability,
    primary
}: {
    draft: BasicFields
    edit: (v: BasicFields) => void
    parent?: ReactNode
    availability?: ReactNode
    primary?: boolean
}) {
    const { t } = useText()
    const id = useId()
    return (
        <>
            {' '}
            <div className={parent ? 'grid grid-cols-1 items-start gap-4 @lg:grid-cols-2' : 'grid gap-4'}>
                <div className="grid min-w-0 gap-2">
                    <Label htmlFor={id + '-name'} className="leading-normal">
                        {t('name')}{' '}
                        <span aria-hidden className="text-destructive">
                            *
                        </span>
                    </Label>
                    <Input
                        id={id + '-name'}
                        className="h-9 focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/20"
                        required
                        maxLength={256}
                        value={draft.title}
                        placeholder={t('subagentNamePlaceholder')}
                        onChange={(e) => edit({ ...draft, title: e.target.value })}
                    />
                </div>
                {parent}
            </div>
            <div className="grid gap-2">
                <Label htmlFor={id + '-description'}>{t('description')}</Label>
                <Input
                    id={id + '-description'}
                    className="h-9 focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/20"
                    maxLength={32000}
                    value={draft.description}
                    placeholder={t('subagentDescriptionPlaceholder')}
                    onChange={(e) => edit({ ...draft, description: e.target.value })}
                />
            </div>
            <div className="grid gap-2">
                <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={id + '-prompt'}>{t('instructions')}</Label>
                    <span className="text-xs text-muted-foreground tabular-nums">
                        {t('characterCount', draft.prompt.length)}
                    </span>
                </div>
                <Textarea
                    id={id + '-prompt'}
                    className="min-h-28 max-h-64 resize-y leading-relaxed focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/20"
                    maxLength={32000}
                    value={draft.prompt}
                    placeholder={t('subagentPromptPlaceholder')}
                    onChange={(e) => edit({ ...draft, prompt: e.target.value })}
                />
            </div>
            <ModelPicker
                title={t('model')}
                inherit={!primary}
                value={draft.copilotModel}
                follow={{
                    role: draft.defaultModelRole,
                    select: (defaultModelRole) => edit({ ...draft, copilotModel: null, defaultModelRole })
                }}
                set={(copilotModel) => edit({ ...draft, copilotModel, defaultModelRole: undefined })}
            />
            <div className="grid grid-cols-1 gap-4 border-t pt-4 @lg:grid-cols-2 @lg:gap-6">
                <Toggle
                    title={t('independentContext')}
                    hint={t('independentContextHint')}
                    value={draft.disableMessageHistory}
                    set={(disableMessageHistory) => edit({ ...draft, disableMessageHistory })}
                />
                {availability}
            </div>
        </>
    )
}
