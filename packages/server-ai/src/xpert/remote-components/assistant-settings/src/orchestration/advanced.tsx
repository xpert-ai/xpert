import { Button } from '@xpert-ai/shadcn-ui'
import { Plus, Trash2 } from '@/icons/hugeicons'
import { useText } from '../i18n'
import { Choice, Num, Text, Toggle } from '../ui'
import { ModelPicker } from '../models'
import { identity } from '../model'
import type { Agent } from './model'

type Props = { agent: Agent; patch: (update: Partial<Agent>) => void }
const types = [
    'string',
    'number',
    'boolean',
    'select',
    'file',
    'array[string]',
    'array[number]',
    'array[file]'
] as const

export function validAdvanced(a: Agent, original: Agent) {
    const names = a.parameters.map((p) => p.name.trim())
    const attempts = a.retry.stopAfterAttempt
    return (
        (a.parameters === original.parameters ||
            (names.every(
                (name) => !!name && name.length <= 256 && !['constructor', '__proto__', 'prototype'].includes(name)
            ) &&
                new Set(names).size === names.length &&
                a.parameters.every(
                    (p) => p.type !== 'select' || (!!p.options?.length && p.options.every((s) => !!s.trim()))
                ))) &&
        (a.attachment === original.attachment || !!a.attachment.variable.trim()) &&
        (a.retry === original.retry || (Number.isInteger(attempts) && attempts >= 1 && attempts <= 10)) &&
        (a.fallback === original.fallback || !a.fallback.enabled || !!identity(a.fallback.copilotModel))
    )
}

export function AgentInputs({ agent, patch }: Props) {
    const { t } = useText()
    const { parameters, promptTemplates } = agent
    return (
        <>
            <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold">{t('flow.parameters')}</h4>
                <Button
                    variant="outline"
                    size="sm"
                    aria-label={t('flow.parameters')}
                    onClick={() =>
                        patch({
                            parameters: [...parameters, { type: 'string', name: '', description: '', optional: false }]
                        })
                    }
                >
                    <Plus />
                    {t('add')}
                </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t('flow.paramHint')}</p>
            {parameters.map((p, i) => {
                const update = (changes: Partial<typeof p>) =>
                    patch({
                        parameters: parameters.map((item, index) => (i === index ? { ...item, ...changes } : item))
                    })
                return (
                    <div key={i} className="grid gap-3 border-t pt-3">
                        <div className="grid items-end gap-2 @md:grid-cols-[1fr_1fr_auto]">
                            <Text title={t('name')} value={p.name} set={(name) => update({ name })} />
                            <Choice
                                title={t('flow.paramType')}
                                value={p.type}
                                options={
                                    p.original !== undefined && !types.some((v) => v === p.type)
                                        ? [[p.type, p.type]]
                                        : types.map((v) => [v, t(`flow.${v}`)])
                                }
                                disabled={p.original !== undefined}
                                set={(type) => update({ type, options: undefined })}
                            />
                            <Button
                                variant="ghost"
                                size="icon"
                                aria-label={t('remove') + ' · ' + (p.name || i + 1)}
                                onClick={() => patch({ parameters: parameters.filter((_, n) => n !== i) })}
                            >
                                <Trash2 />
                            </Button>
                        </div>
                        {p.description !== null && (
                            <Text
                                title={t('description')}
                                value={p.description}
                                set={(description) => update({ description })}
                            />
                        )}
                        {p.type === 'select' && (
                            <Text
                                area
                                title={t('flow.paramOptions')}
                                value={p.options?.join('\n') ?? ''}
                                set={(options) => update({ options: options.split('\n') })}
                            />
                        )}
                        <Toggle
                            title={t('flow.paramOptional')}
                            value={p.optional}
                            set={(optional) => update({ optional })}
                        />
                    </div>
                )
            })}
            <div className="flex items-center justify-between gap-2 border-t pt-4">
                <h4 className="font-semibold">{t('flow.templates')}</h4>
                <Button
                    variant="outline"
                    size="sm"
                    aria-label={t('flow.templates')}
                    onClick={() => patch({ promptTemplates: [...promptTemplates, { role: 'human', text: '' }] })}
                >
                    <Plus />
                    {t('add')}
                </Button>
            </div>
            {promptTemplates.map((p, i) => {
                const update = (changes: Partial<typeof p>) =>
                    patch({
                        promptTemplates: promptTemplates.map((item, index) =>
                            i === index ? { ...item, ...changes } : item
                        )
                    })
                return (
                    <div key={i} className="grid gap-3">
                        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                            <Choice
                                title={t('flow.role')}
                                value={p.role}
                                options={[
                                    ['human', t('flow.human')],
                                    ['ai', t('flow.ai')]
                                ]}
                                set={(role) => update({ role: role === 'ai' ? 'ai' : 'human' })}
                            />
                            <Button
                                variant="ghost"
                                size="icon"
                                aria-label={t('remove') + ' · ' + (i + 1)}
                                onClick={() => patch({ promptTemplates: promptTemplates.filter((_, n) => n !== i) })}
                            >
                                <Trash2 />
                            </Button>
                        </div>
                        <Text area title={t('flow.content')} value={p.text} set={(text) => update({ text })} />
                    </div>
                )
            })}
        </>
    )
}

export function Execution({ agent, patch }: Props) {
    const { t } = useText()
    const { retry, fallback, attachment } = agent
    return (
        <div className="grid gap-3 divide-y [&>div]:pb-3">
            <div className="grid gap-2">
                {(['sensitive', 'mute', 'end'] as const).map((k) => (
                    <Toggle key={k} title={t(`flow.${k}`)} value={agent[k]} set={(v) => patch({ [k]: v })} />
                ))}
            </div>
            <div className="grid gap-3">
                <Toggle
                    title={t('flow.attachment')}
                    value={attachment.enabled}
                    set={(enabled) => patch({ attachment: { ...attachment, enabled } })}
                />
                {attachment.enabled && (
                    <div className="grid gap-3 @md:grid-cols-2">
                        <Text
                            title={t('flow.variable')}
                            value={attachment.variable}
                            set={(variable) => patch({ attachment: { ...attachment, variable } })}
                        />
                        <Choice
                            title={t('flow.resolution')}
                            value={attachment.resolution}
                            options={[
                                ['high', t('flow.high')],
                                ['low', t('flow.low')]
                            ]}
                            set={(v) =>
                                patch({ attachment: { ...attachment, resolution: v === 'high' ? 'high' : 'low' } })
                            }
                        />
                    </div>
                )}
            </div>
            <div className="grid gap-3">
                <Toggle
                    title={t('flow.retry')}
                    value={retry.enabled}
                    set={(enabled) => patch({ retry: { ...retry, enabled } })}
                />
                {retry.enabled && (
                    <Num
                        title={t('flow.attempts')}
                        min={1}
                        max={10}
                        value={retry.stopAfterAttempt}
                        set={(stopAfterAttempt) => patch({ retry: { ...retry, stopAfterAttempt } })}
                    />
                )}
            </div>
            <div className="grid gap-3">
                <Toggle
                    title={t('flow.fallback')}
                    value={fallback.enabled}
                    set={(enabled) => patch({ fallback: { ...fallback, enabled } })}
                />
                {fallback.enabled && (
                    <ModelPicker
                        title={t('flow.fallbackModel')}
                        value={fallback.copilotModel}
                        set={(copilotModel) => patch({ fallback: { ...fallback, copilotModel } })}
                    />
                )}
            </div>
        </div>
    )
}
