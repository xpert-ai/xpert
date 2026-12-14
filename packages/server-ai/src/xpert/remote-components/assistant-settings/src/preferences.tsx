import { Button, Checkbox, Input, Label } from '@xpert-ai/shadcn-ui'
import {
    Brain,
    File,
    Folders,
    FileText,
    FileAudio,
    Image,
    Video,
    MessageSquare,
    Minus,
    Plus,
    Paperclip
} from '@/icons/hugeicons'
import type { Patch, Values } from './model'
import { useText } from './i18n'
import { Group, Num, Text, Toggle } from './ui'

type Editor<K extends keyof Values> = { value: Values[K]; patch: Patch }

export function Files({ value, patch }: Editor<'files'>) {
    const { t } = useText()
    const fileTypes = [
        ['document', t('document'), FileText],
        ['image', t('image'), Image],
        ['audio', t('audio'), FileAudio],
        ['video', t('video'), Video],
        ['others', t('other'), File]
    ] as const
    const change = (maxNum: number) => patch('files', { ...value, maxNum })
    const amount = Number.isFinite(value.maxNum) ? value.maxNum : 0
    return (
        <>
            <Toggle
                icon={Paperclip}
                title={t('allowUploads')}
                value={value.enabled}
                set={(enabled) => patch('files', { ...value, enabled })}
            />
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-muted/50 p-4">
                <div className="grid gap-1">
                    <Label>{t('fileLimit')}</Label>
                    <p className="text-sm text-muted-foreground">{t('filesHelp')}</p>
                </div>
                <div className="flex items-center gap-2">
                    <Button
                        variant="outline"
                        size="icon"
                        aria-label={t('decrease')}
                        disabled={amount <= 1}
                        onClick={() => change(Math.min(10, amount - 1))}
                    >
                        <Minus />
                    </Button>
                    <Input
                        type="number"
                        className="w-16 appearance-textfield bg-background text-center font-semibold tabular-nums [&::-webkit-inner-spin-button]:appearance-none"
                        aria-label={t('fileLimit')}
                        min={1}
                        max={10}
                        value={Number.isFinite(value.maxNum) ? value.maxNum : ''}
                        onChange={(e) => change(e.target.valueAsNumber)}
                    />
                    <Button
                        variant="outline"
                        size="icon"
                        aria-label={t('increase')}
                        disabled={amount >= 10}
                        onClick={() => change(Math.max(1, amount + 1))}
                    >
                        <Plus />
                    </Button>
                </div>
            </div>
            <Group
                title={t('fileTypes')}
                icon={Folders}
                action={
                    <span className="text-sm text-muted-foreground">{t('selectedCount', value.fileTypes.length)}</span>
                }
            >
                <div className="grid grid-cols-1 gap-3 @xs:grid-cols-2 @xl:grid-cols-3">
                    {fileTypes.map(([type, title, Icon]) => {
                        const selected = value.fileTypes.includes(type)
                        return (
                            <Label
                                key={type}
                                className={
                                    'flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 transition-colors ' +
                                    (selected ? 'border-info/40 bg-info/5' : 'hover:bg-muted/40')
                                }
                            >
                                <Icon className={selected ? 'size-5 text-info' : 'size-5 text-muted-foreground'} />
                                <span className="min-w-0 flex-1">{title}</span>
                                <Checkbox
                                    aria-label={title}
                                    checked={selected}
                                    onCheckedChange={(on) =>
                                        patch('files', {
                                            ...value,
                                            fileTypes: on
                                                ? [...value.fileTypes, type]
                                                : value.fileTypes.filter((k) => k !== type)
                                        })
                                    }
                                    className="data-checked:border-info data-checked:bg-info"
                                />
                            </Label>
                        )
                    })}
                </div>
            </Group>
        </>
    )
}

export function Memory({ value, patch }: Editor<'memory'>) {
    const { t } = useText()
    const summary = value.summary
    const edit = (delta: Partial<typeof summary>) => patch('memory', { ...value, summary: { ...summary, ...delta } })
    const { maxMessages, retainMessages } = summary
    const summarized = maxMessages - retainMessages
    const valid =
        Number.isInteger(maxMessages) &&
        Number.isInteger(retainMessages) &&
        maxMessages <= 200 &&
        summarized >= 4 &&
        retainMessages >= 0
    return (
        <>
            <Toggle
                icon={Brain}
                title={t('fileMemory')}
                hint={t('memoryHint')}
                value={value.enabled}
                set={(enabled) => patch('memory', { ...value, enabled })}
            />
            <div className="grid min-w-0 grid-cols-1 gap-5 border-t pt-5">
                <Toggle
                    icon={MessageSquare}
                    title={t('summarizeContext')}
                    hint={t('summaryHint')}
                    value={summary.enabled}
                    set={(enabled) => edit({ enabled })}
                />
                <div className="grid grid-cols-1 gap-4 @sm:grid-cols-2">
                    <Num
                        title={t('summaryThreshold')}
                        min={4}
                        max={200}
                        value={maxMessages}
                        set={(maxMessages) => edit({ maxMessages })}
                    />
                    <Num
                        title={t('retainedMessages')}
                        min={0}
                        max={196}
                        value={retainMessages}
                        set={(retainMessages) => edit({ retainMessages })}
                    />
                </div>
                <div className="grid gap-3">
                    {valid && (
                        <>
                            <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                                <span className="bg-info" style={{ flex: summarized }} />
                                <span className="bg-success/70" style={{ flex: retainMessages }} />
                            </div>
                            <div className="flex flex-wrap justify-between gap-2 text-xs font-medium tabular-nums">
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="size-2 rounded-sm bg-info" />
                                    {t('toSummarize', summarized)}
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="size-2 rounded-sm bg-success/70" />
                                    {t('toKeep', retainMessages)}
                                </span>
                            </div>
                        </>
                    )}
                    <p className={valid ? 'text-sm text-muted-foreground' : 'text-sm text-destructive'}>
                        {t('rangeHint')}
                    </p>
                </div>
                <Text area title={t('summaryPrompt')} value={summary.prompt} set={(prompt) => edit({ prompt })} />
            </div>
        </>
    )
}
