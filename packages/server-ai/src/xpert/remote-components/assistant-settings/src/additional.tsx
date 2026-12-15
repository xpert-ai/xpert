import { useEffect, useState } from 'react'
import { Badge, Button, Textarea } from '@xpert-ai/shadcn-ui'
import { SlidersHorizontal, Zap, AudioLines, UserRound, Sparkles, Save, RotateCcw } from '@/icons/hugeicons'
import { z } from 'zod'
import { action, type Patch, type Selection } from './model'
import { Choice, Group, Hint, Empty, Num, Pending, Toggle, useData } from './ui'
import { useText } from './i18n'
import { ModelCascader, display } from './model-cascader'
import type { Write } from './graph'

const capability = z.object({
    key: z.string(),
    label: z.string(),
    description: z.string().nullish(),
    required: z.boolean(),
    available: z.boolean(),
    reason: z.string().nullish()
})
const voice = z.object({ id: z.string(), label: z.string() })
const config = z.object({
    options: z.array(capability),
    creation: z
        .object({ mode: z.enum(['simple', 'advanced']), autonomous: z.boolean(), personalPublish: z.boolean() })
        .optional(),
    selected: z.array(z.string()),
    revision: z.string(),
    canInstall: z.boolean(),
    modelAvailable: z.boolean().nullable(),
    reason: z.string().nullish(),
    realtimeVoice: z.object({ modelId: z.string(), voice: z.string() }).nullish(),
    realtimeModels: z.array(
        voice.extend({ display: display.optional(), voices: z.array(voice), defaultVoice: z.string() })
    ),
    providers: z.array(z.string()),
    sandboxProvider: z.string().nullish()
})
export function Capabilities({
    selection,
    set,
    voiceOnly,
    patch,
    limit,
    revision
}: {
    selection?: Selection
    set: (v: Selection) => void
    voiceOnly: boolean
    patch: Patch
    limit: number
    revision: string
}) {
    const { t } = useText()
    const state = useData('capabilities', config, { selected: selection?.capabilities })
    const [last, keep] = useState<z.output<typeof config>>()
    useEffect(() => {
        if (state.data) keep(state.data)
    }, [state.data])
    const data = state.data ?? last
    if (!data) return <Pending state={state} />
    if (revision !== data.revision) return <p role="alert">{t('capabilitiesChanged')}</p>
    const value = selection ?? {
        capabilities: data.selected,
        creation: data.creation,
        realtimeVoice: data.realtimeVoice ?? undefined,
        sandboxProvider: data.sandboxProvider ?? ''
    }
    const update = (patch: Partial<Selection>) => set({ ...value, ...patch })
    const creation = value.creation ?? { mode: 'simple' as const, autonomous: false, personalPublish: false }
    const active = new Set(
        data.options.filter((o) => o.required || value.capabilities.includes(o.key)).map((o) => o.key)
    )
    const voiceModel = data.realtimeModels.find((m) => m.id === value.realtimeVoice?.modelId)
    return (
        <>
            <Pending state={state} />
            {!voiceOnly && (
                <>
                    <Group
                        title={t('availableCapabilities')}
                        icon={Zap}
                        action={<span className="text-sm text-muted-foreground">{t('activeCount', active.size)}</span>}
                    >
                        {!data.options.length && <Empty icon={Zap}>{t('noOptions')}</Empty>}
                        <div className="grid grid-cols-1 divide-y [&>label]:py-3.5 [&>label:first-child]:pt-0 [&>label:last-child]:pb-0">
                            {data.options.map((item) => (
                                <Toggle
                                    key={item.key}
                                    title={item.label}
                                    badge={
                                        item.required ? (
                                            <Badge variant="secondary">{t('required')}</Badge>
                                        ) : !item.available ? (
                                            <Badge variant="outline">{t('unavailable')}</Badge>
                                        ) : null
                                    }
                                    hint={item.reason || item.description || ''}
                                    value={active.has(item.key)}
                                    disabled={
                                        item.required ||
                                        (!item.available && !value.capabilities.includes(item.key)) ||
                                        state.loading
                                    }
                                    set={(on) =>
                                        update({
                                            capabilities: on
                                                ? [...value.capabilities, item.key]
                                                : value.capabilities.filter((k) => k !== item.key)
                                        })
                                    }
                                />
                            ))}
                        </div>
                    </Group>
                    {active.has('assistant-creation') && (
                        <Group title={t('creation')} icon={Sparkles}>
                            <Choice
                                title={t('creationMode')}
                                value={creation.mode}
                                options={[
                                    ['simple', t('creationSimple')],
                                    ['advanced', t('creationAdvanced')]
                                ]}
                                set={(mode) =>
                                    update({
                                        creation: { ...creation, mode: mode === 'advanced' ? 'advanced' : 'simple' }
                                    })
                                }
                            />
                            <Toggle
                                title={t('creationAuto')}
                                hint={t('creationAutoHint')}
                                value={creation.autonomous}
                                set={(autonomous) => update({ creation: { ...creation, autonomous } })}
                            />
                            <Toggle
                                title={t('creationPublish')}
                                hint={t('creationPublishHint')}
                                value={creation.personalPublish}
                                set={(personalPublish) => update({ creation: { ...creation, personalPublish } })}
                            />
                        </Group>
                    )}
                    <Group title={t('runtime')} icon={SlidersHorizontal}>
                        <div className="grid grid-cols-1 gap-4 @md:grid-cols-2">
                            {active.has('sandbox-tools') && (
                                <Choice
                                    title={t('sandboxProvider')}
                                    value={value.sandboxProvider}
                                    empty={t('platformDefault')}
                                    set={(sandboxProvider) => update({ sandboxProvider })}
                                    options={data.providers.map((p) => [p, p])}
                                />
                            )}
                            <Num
                                title={t('recursionLimit')}
                                value={limit}
                                min={10}
                                max={10000}
                                step={10}
                                set={(recursionLimit) => patch('runtime', { recursionLimit })}
                            />
                        </div>
                    </Group>
                </>
            )}
            {(!data.canInstall || data.modelAvailable === false) && (
                <p role="alert" className="text-destructive">
                    {data.reason || t('choosePrimaryFirst')}
                </p>
            )}
            {active.has('realtime-voice') ? (
                <Group title={t('realtimeCalls')} icon={AudioLines}>
                    <div className="grid grid-cols-1 gap-4 @md:grid-cols-2">
                        <ModelCascader
                            title={t('realtimeModel')}
                            value={value.realtimeVoice?.modelId ?? ''}
                            models={data.realtimeModels}
                            set={(id) =>
                                id !== voiceModel?.id &&
                                update({
                                    realtimeVoice: {
                                        modelId: id,
                                        voice: data.realtimeModels.find((m) => m.id === id)?.defaultVoice ?? ''
                                    }
                                })
                            }
                        />
                        {voiceModel && (
                            <Choice
                                title={t('voice')}
                                value={value.realtimeVoice?.voice}
                                options={voiceModel.voices.map((v) => [v.id, v.label])}
                                set={(voice) => update({ realtimeVoice: { modelId: voiceModel.id, voice } })}
                            />
                        )}
                    </div>
                </Group>
            ) : (
                voiceOnly && <Hint>{t('enableRealtime')}</Hint>
            )}
        </>
    )
}

const preferences = z.object({ bindingId: z.string(), soul: z.string(), profile: z.string() })
export function Personal({ dirty, run }: { dirty: (v: boolean) => void; run: Write }) {
    const { t } = useText()
    const state = useData('personalization', preferences)
    const [draft, set] = useState<z.output<typeof preferences>>()
    const value = draft ?? state.data
    if (!value) return <Pending state={state} />
    function reset() {
        set(undefined)
        dirty(false)
    }
    return (
        <>
            {(['soul', 'profile'] as const).map((key) => {
                const soul = key === 'soul',
                    file = t(soul ? 'soulDocument' : 'profileDocument')
                return (
                    <Group
                        key={key}
                        title={t(soul ? 'soulName' : 'profileName')}
                        icon={soul ? Sparkles : UserRound}
                        action={
                            <Badge className="font-mono font-normal text-muted-foreground" variant="secondary">
                                {file}
                            </Badge>
                        }
                    >
                        <div className="grid grid-cols-1 gap-2">
                            <Textarea
                                aria-label={file}
                                className="min-h-40 resize-y p-4 text-sm leading-relaxed"
                                value={value[key]}
                                placeholder={t(soul ? 'soulPrompt' : 'profilePrompt')}
                                onChange={(e) => {
                                    set({ ...value, [key]: e.target.value })
                                    dirty(true)
                                }}
                            />
                            <span className="text-right text-xs text-muted-foreground tabular-nums">
                                {t('characterCount', Array.from(value[key]).length)}
                            </span>
                        </div>
                    </Group>
                )
            })}
            <div className="flex flex-wrap justify-end gap-2">
                <Button variant="outline" disabled={!draft} onClick={reset}>
                    <RotateCcw />
                    {t('reset')}
                </Button>
                <Button
                    data-save-editor
                    disabled={!draft}
                    onClick={() =>
                        run(async () => {
                            await action('preferences', value)
                            reset()
                            state.retry()
                        })
                    }
                >
                    <Save />
                    {t('savePreferences')}
                </Button>
            </div>
        </>
    )
}
