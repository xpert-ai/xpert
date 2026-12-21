import { roleLabels } from '../../../../../shared/remote-components/model-cascader'
import { memo } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xpert-ai/shadcn-ui/workflow-editor'
import { Badge } from '@xpert-ai/shadcn-ui'
import {
    Lock,
    Paperclip,
    BookOpen,
    Wrench,
    Database,
    Puzzle,
    Users,
    Workflow,
    EyeOff,
    ShieldCheck,
    Flag
} from '@/icons/hugeicons'
import { useText } from '../i18n'
import { AgentAvatar } from '../identity'
import { ProviderIcon } from '../../../../../shared/remote-components/model-cascader'
import { refs, type Agent } from './model'

export type AgentNode = Node<{ agent: Agent; icon?: string | null; label?: string }, 'agent'>
const refIcons = {
    tools: Wrench,
    knowledge: Database,
    middleware: Puzzle,
    skills: BookOpen,
    workflow: Workflow,
    experts: Users,
    other: Paperclip
}

export const AgentCard = memo(
    function AgentCard({ data, selected, isConnectable }: NodeProps<AgentNode>) {
        const { agent: a } = data
        const { t } = useText()
        return (
            <div
                className={
                    'relative grid gap-2 rounded-xl border bg-card p-3 text-card-foreground shadow-sm ' +
                    (selected ? 'border-info ring-2 ring-info/20' : 'border-border')
                }
            >
                <div className="flex min-w-0 items-center gap-2">
                    <AgentAvatar title={a.title} avatar={a.avatar} size="md" />
                    <span className="min-w-0 flex-1 truncate font-semibold" title={a.title}>
                        {a.title}
                    </span>
                    {a.primary && <Badge variant="secondary">{t('flow.primary')}</Badge>}
                    {a.readonly && <Lock className="size-4" aria-label={t('flow.readonly')} />}
                </div>
                <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <ProviderIcon src={data.icon} />
                    <span className="min-w-0 truncate">
                        {a.defaultModelRole
                            ? t(roleLabels[a.defaultModelRole])
                            : data.label || a.copilotModel?.model || t('inheritPrimary')}
                    </span>
                    {a.sensitive && <ShieldCheck className="size-3.5" aria-label={t('flow.sensitive')} />}
                    {a.mute && <EyeOff className="size-3.5" aria-label={t('flow.mute')} />}
                    {a.end && <Flag className="size-3.5" aria-label={t('flow.end')} />}
                </div>
                {a.protected && (
                    <div className="flex flex-wrap items-center gap-2 border-t pt-2 text-xs text-muted-foreground">
                        {refs.keyof().options.map((k) => {
                            const Icon = refIcons[k]
                            return (
                                a.refs[k] > 0 && (
                                    <span key={k} title={t(`flow.${k}`)} className="inline-flex items-center gap-1">
                                        <Icon className="size-3.5" />
                                        {a.refs[k]}
                                    </span>
                                )
                            )
                        })}
                    </div>
                )}
                <Handle type="target" id="agent-in" position={Position.Top} isConnectable={isConnectable} />
                <Handle type="source" id="agent-out" position={Position.Bottom} isConnectable={isConnectable} />
                <Handle type="target" id="edge-in" position={Position.Left} isConnectable={isConnectable} />
                <Handle type="source" id="edge-out" position={Position.Right} isConnectable={isConnectable} />
                <Handle
                    type="source"
                    id="route-fail"
                    position={Position.Right}
                    style={{ top: '80%' }}
                    title={t('wf.fail')}
                    aria-label={t('wf.fail')}
                    isConnectable={isConnectable}
                />
            </div>
        )
    },
    (prev, next) =>
        prev.selected === next.selected &&
        prev.isConnectable === next.isConnectable &&
        prev.data.agent === next.data.agent &&
        prev.data.icon === next.data.icon &&
        prev.data.label === next.data.label
)
