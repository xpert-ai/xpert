import { useState } from 'react'
import {
    Button,
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogAction,
    AlertDialogCancel
} from '@xpert-ai/shadcn-ui'
import { Trash2, X } from '@/icons/hugeicons'
import { useText } from '../i18n'
import { workflowConfig } from '../../../../assistant-settings/orchestration/workflow.schema'
import {
    variablesFor,
    validReferences,
    mapReferences
} from '../../../../assistant-settings/orchestration/workflow-variables'
import { registry } from './workflow'
import { StepFields, TextField } from './workflow-fields'
import type { Graph, Workflow } from './model'

type Props = {
    node: Workflow
    graph: Graph
    fresh: boolean
    apply: (n: Workflow) => void
    remove: () => void
    close: () => void
    openStudio: () => void
    editing: () => void
}
export function StepPanel({ node, graph, fresh, apply, remove, close, openStudio, editing }: Props) {
    const { t } = useText()
    const [confirm, ask] = useState(false)
    const [item, set] = useState(node)
    const { config, title } = item
    const definition = registry(t).get(node.kind)
    const header = (
        <div className="flex items-center gap-2 [&>svg]:size-4">
            {definition?.icon}
            <strong className="flex-1 truncate">{definition?.label ?? node.kind}</strong>
            <Button variant="ghost" size="icon-sm" aria-label={t('close')} onClick={close}>
                <X />
            </Button>
        </div>
    )
    if (node.readonly || !config)
        return (
            <div className="grid gap-3 p-4">
                {header}
                <span className="break-words">
                    {node.title} · {t('flow.readonly')}
                </span>
                <Button onClick={openStudio}>{t('studio')}</Button>
            </div>
        )
    const nodes = [...graph.nodes, ...graph.workflows]
    const available = variablesFor(
        graph.variables,
        nodes.filter((n) => n.key !== node.key)
    )
    const variables = available.map((v) => ({
        ...v,
        group: v.owner ? nodes.find((n) => n.key === v.owner)?.title : t('wf.state')
    }))
    const valid =
        title.trim() &&
        title.trim().length <= 256 &&
        workflowConfig.safeParse(config).success &&
        validReferences(config, available) &&
        !(
            config.type === 'agent-workflow' &&
            graph.workflows.some(
                (n) =>
                    n.key !== node.key && n.config?.type === 'agent-workflow' && n.config.toolName === config.toolName
            )
        )
    const changed = JSON.stringify(node) !== JSON.stringify(item)
    let locked = node.protected || graph.routes.some((c) => c.readonly && (c.from === node.key || c.to === node.key))
    for (const n of graph.workflows)
        if (n.key !== node.key && n.config)
            mapReferences(n.config, (path) => {
                if (path.startsWith(node.key.toLowerCase() + '_channel.')) locked = true
                return path
            })
    function update(next: Workflow) {
        set(next)
        editing()
    }
    return (
        <>
            <div className="sticky top-0 z-10 border-b bg-card px-4 py-2">{header}</div>
            <div className="grid min-w-0 gap-3 p-4">
                <TextField title={t('wf.title')} value={title} onChange={(title) => update({ ...item, title })} />
                <StepFields
                    id={node.key}
                    graph={graph}
                    config={config}
                    variables={variables}
                    change={(config) => update({ ...item, config })}
                />
                {!valid && changed && (
                    <p role="alert" className="text-xs text-destructive">
                        {t('wf.invalid')}
                    </p>
                )}
                {!fresh && locked && <p className="text-xs text-muted-foreground">{t('wf.inUse')}</p>}
            </div>
            <div className="sticky bottom-0 flex items-center gap-1 border-t bg-card px-3 py-2">
                {!fresh && (
                    <Button
                        disabled={locked}
                        variant="ghost"
                        size="icon"
                        className="text-destructive"
                        aria-label={t('wf.delete')}
                        onClick={() => ask(true)}
                    >
                        <Trash2 />
                    </Button>
                )}
                <Button className="ml-auto" variant="ghost" onClick={close}>
                    {t('cancel')}
                </Button>
                <Button
                    data-save-editor=""
                    disabled={!valid || (!changed && !fresh)}
                    onClick={() => apply({ ...item, title: title.trim(), position: node.position })}
                >
                    {t('flow.apply')}
                </Button>
            </div>
            {confirm && (
                <AlertDialog open onOpenChange={ask}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>{t('wf.delete')}</AlertDialogTitle>
                            <AlertDialogDescription>{t('wf.deleteHint')}</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                            <AlertDialogAction onClick={remove}>{t('confirm')}</AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            )}
        </>
    )
}
