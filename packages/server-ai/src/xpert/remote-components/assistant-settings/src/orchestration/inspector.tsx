import { useState } from 'react'
import {
    AlertDialog,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogContent,
    AlertDialogFooter,
    AlertDialogAction,
    AlertDialogCancel,
    Button,
    Tabs,
    TabsList,
    TabsContent,
    TabsTrigger
} from '@xpert-ai/shadcn-ui'
import { Bot, X, Copy, Pencil, Trash2, ExternalLink } from '@/icons/hugeicons'
import { AgentAvatar, AgentChoice } from '../identity'
import { useText } from '../i18n'
import { AgentInputs, Execution, validAdvanced } from './advanced'
import { AgentFields } from '../subagent-dialog'
import { EditorDialog } from '../editor-dialog'
import { basicFields, canRemove } from './editor'
import { refs, type Agent, type Graph } from './model'

export type Resource = 'middleware' | 'skills' | 'externalExperts'
export type AgentForm = {
    drop?: { from: string; port?: string }
    agent: Agent
    parent?: string
    type?: 'agent' | 'edge'
}
export function AgentEditor({
    form,
    agents,
    close,
    save,
    editing
}: {
    form: AgentForm
    agents: Agent[]
    close: () => void
    save: (agent: Agent, parent?: string) => void
    editing: (modified: boolean) => void
}) {
    const { t } = useText()
    const [value, set] = useState(form.agent)
    const [parent, choose] = useState(form.parent)
    const valid = validAdvanced(value, form.agent)
    const modified = JSON.stringify(form.agent) !== JSON.stringify(value) || parent !== form.parent
    function change(next: Agent, key?: string) {
        set(next)
        choose(key)
        editing(JSON.stringify(form.agent) !== JSON.stringify(next) || key !== form.parent)
    }
    return (
        <EditorDialog
            open
            onOpenChange={(v) => {
                if (!v) close()
            }}
            icon={Bot}
            title={t(form.parent || form.drop ? 'flow.new' : 'flow.edit')}
            description={t('flow.formHint')}
            discardHint={t('discardSubagentHint')}
            modified={modified}
            busy={false}
            error={valid ? '' : t('flow.invalidForm')}
            canSave={modified && !!value.title.trim() && value.title.trim().length <= 256 && valid}
            saveLabel={t('flow.apply')}
            onSave={() => save({ ...value, title: value.title.trim() }, parent)}
        >
            <Tabs defaultValue="basic" className="min-w-0 gap-4">
                <TabsList className="w-full flex-wrap group-data-horizontal/tabs:h-auto">
                    {(['basic', 'inputs', 'run'] as const).map((k) => (
                        <TabsTrigger key={k} value={k}>
                            {t(`flow.${k}`)}
                        </TabsTrigger>
                    ))}
                </TabsList>
                <TabsContent value="basic" className="grid min-w-0 gap-4 data-[state=inactive]:hidden">
                    <AgentFields
                        draft={basicFields(value)}
                        primary={value.primary}
                        edit={(fields) => change({ ...value, ...fields }, parent)}
                        parent={
                            parent ? (
                                <AgentChoice
                                    agents={agents.filter((a) => !a.readonly && !a.group)}
                                    title={t(form.type === 'edge' ? 'flow.upstream' : 'parent')}
                                    value={parent}
                                    set={(key) => change(value, key)}
                                />
                            ) : undefined
                        }
                    />
                </TabsContent>
                <TabsContent value="inputs" className="grid min-w-0 gap-3 data-[state=inactive]:hidden">
                    <AgentInputs agent={value} patch={(fields) => change({ ...value, ...fields }, parent)} />
                </TabsContent>
                <TabsContent value="run">
                    <Execution agent={value} patch={(fields) => change({ ...value, ...fields }, parent)} />
                </TabsContent>
            </Tabs>
        </EditorDialog>
    )
}

export function ConfirmRemoval({
    agent,
    onClose,
    onRemove
}: {
    agent: Agent
    onClose: () => void
    onRemove: () => void
}) {
    const { t } = useText()
    return (
        <AlertDialog open onOpenChange={(v) => !v && onClose()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        {t('flow.delete')} · {agent.title}
                    </AlertDialogTitle>
                    <AlertDialogDescription>{t('flow.confirmDelete')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                    <AlertDialogAction onClick={onRemove}>{t('flow.delete')}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}

export function Inspector({
    agent: a,
    modelLabel,
    graph,
    edit,
    duplicate,
    remove,
    close,
    open
}: {
    agent: Agent
    modelLabel?: string
    graph: Graph
    edit: () => void
    duplicate: () => void
    remove: () => void
    close: () => void
    open: (section: Resource | 'studio') => void
}) {
    const { t } = useText()
    const protectedAgent = !canRemove(graph, a)
    return (
        <div className="flex min-w-0 flex-col gap-4 p-4">
            <div className="flex items-center gap-2">
                <AgentAvatar title={a.title} avatar={a.avatar} size="md" />
                <h3 className="min-w-0 flex-1 truncate font-semibold" title={a.title}>
                    {a.title}
                </h3>
                <Button size="icon-sm" variant="ghost" aria-label={t('close')} onClick={close}>
                    <X />
                </Button>
            </div>
            {a.description && (
                <p className="line-clamp-3 text-sm wrap-anywhere text-muted-foreground">{a.description}</p>
            )}
            <div className="grid min-w-0 gap-1 text-sm">
                <span className="text-xs text-muted-foreground">{t('model')}</span>
                <span className="truncate">{modelLabel || a.copilotModel?.model || t('inheritPrimary')}</span>
            </div>
            {a.readonly ? (
                <span>{t('flow.readonly')}</span>
            ) : (
                <div className="flex flex-wrap gap-2">
                    <Button onClick={edit}>
                        <Pencil />
                        {t('edit')}
                    </Button>
                    <Button variant="outline" title={t('flow.duplicateHint')} onClick={duplicate}>
                        <Copy />
                        {t('flow.duplicate')}
                    </Button>
                </div>
            )}
            <div className="grid gap-2 border-t pt-3">
                <span className="text-xs font-medium text-muted-foreground">{t('flow.refs')}</span>
                {refs.keyof().options.map((k) => {
                    const target =
                        k === 'middleware' || k === 'skills' ? k : k === 'experts' ? 'externalExperts' : 'studio'
                    return (
                        a.refs[k] > 0 && (
                            <Button variant="ghost" key={k} className="justify-start" onClick={() => open(target)}>
                                {t(`flow.${k}`)}
                                <span className="ml-auto tabular-nums">{a.refs[k]}</span>
                                <ExternalLink />
                            </Button>
                        )
                    )
                })}
                {!a.protected && <span className="text-sm">{t('flow.noRefs')}</span>}
            </div>
            {!a.primary && !a.readonly && (
                <>
                    {protectedAgent && <p className="text-xs text-muted-foreground">{t('flow.protected')}</p>}
                    <Button variant="outline" className="text-destructive" disabled={protectedAgent} onClick={remove}>
                        <Trash2 />
                        {t('flow.delete')}
                    </Button>
                </>
            )}
        </div>
    )
}
