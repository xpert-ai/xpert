import { useId } from 'react'
import {
    Button,
    Input,
    Label,
    Avatar,
    AvatarImage,
    AvatarFallback,
    Popover,
    PopoverContent,
    PopoverTrigger,
    Badge,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@xpert-ai/shadcn-ui'
import {
    KeyRound,
    Lock,
    Upload,
    Plus,
    AudioLines,
    Mic,
    MessageSquare,
    Sparkles,
    LayoutDashboard
} from '@/icons/hugeicons'
import { move, tags, workbenchViews, type Patch, type Snapshot, type Values } from './model'
import { Checks, Field, Group, Pending, Sort, Text, Toggle, useData } from './ui'
import { Appearance } from './appearance'
import { Files, Memory } from './preferences'
import { useText } from './i18n'
import { Models, ModelPicker } from './models'
import { AgentAvatar, avatarEmoji, ProviderAvatar } from './identity'

type StarterQuestion = Values['conversation']['opener']['questions'][number]
type StarterKind = 'prompt' | 'url' | 'view'

function starterKind(question: StarterQuestion): StarterKind {
    if ('url' in question) return 'url'
    if ('viewKey' in question) return 'view'
    return 'prompt'
}

function starterValue(question: StarterQuestion): string {
    const kind = starterKind(question)
    if (kind === 'url') return question.url
    if (kind === 'view') return question.viewKey
    return 'prompt' in question ? question.prompt : ''
}

function updateStarter(
    question: StarterQuestion,
    kind: StarterKind,
    value: string,
    label = question.label
): StarterQuestion {
    if (kind === 'url')
        return { label, url: value, ...('prompt' in question && question.prompt ? { prompt: question.prompt } : {}) }
    if (kind === 'view') return { label, viewKey: value }
    return { label, prompt: value }
}

export function AssistantIdentity({ general, name }: { general: Values['general']; name: string }) {
    const { avatar, title } = general
    const display = title.trim() || name
    return (
        <>
            <AgentAvatar avatar={avatar} title={display} size="md" />
            <span className="truncate font-medium" title={display}>
                {display}
            </span>
        </>
    )
}

function General({
    data,
    value,
    patch,
    upload
}: {
    data: Snapshot
    value: Values['general']
    patch: Patch
    upload: (file: File) => void
}) {
    const { t } = useText()
    const uploadId = useId()
    const list = useData('tags', tags)
    const update = (v: Partial<typeof value>) => patch('general', { ...value, ...v })
    const avatar = value.avatar
    const emoji = avatarEmoji(avatar)
    return (
        <>
            <div className="flex flex-wrap items-center gap-4 rounded-xl bg-muted/50 p-4 @sm:gap-5 @sm:p-5">
                <Avatar className="size-20 rounded-2xl border bg-background shadow-xs after:hidden">
                    {avatar?.url && <AvatarImage className="rounded-2xl" src={avatar.url} alt="" />}
                    <AvatarFallback
                        className="rounded-2xl bg-background text-4xl"
                        style={{ backgroundColor: avatar?.background ?? undefined }}
                    >
                        {emoji || data.name.slice(0, 1)}
                    </AvatarFallback>
                </Avatar>
                <div className="grid min-w-0 gap-2.5">
                    <h3 className="font-semibold">{t('avatarLabel')}</h3>
                    <div className="flex flex-wrap items-center gap-2">
                        <Input
                            className="w-20 bg-background text-center"
                            aria-label={t('emoji')}
                            placeholder={t('emoji')}
                            maxLength={24}
                            value={emoji}
                            onChange={(e) => {
                                const icon = e.target.value
                                update({
                                    avatar: {
                                        background: avatar?.background ?? undefined,
                                        emoji: icon
                                            ? {
                                                  id: icon,
                                                  unified: Array.from(icon, (c) => c.codePointAt(0)?.toString(16)).join(
                                                      '-'
                                                  )
                                              }
                                            : undefined
                                    }
                                })
                            }}
                        />
                        <Popover>
                            <PopoverTrigger asChild>
                                <Button variant="outline" size="icon" aria-label={t('background')}>
                                    <span
                                        className="size-5 rounded-full border bg-muted"
                                        style={{ backgroundColor: avatar?.background ?? undefined }}
                                    />
                                </Button>
                            </PopoverTrigger>
                            <PopoverContent align="start" className="grid max-w-[90vw] gap-3">
                                <Field title={t('avatarBackground')}>
                                    <div className="flex flex-wrap gap-2">
                                        {[
                                            'bg-primary',
                                            'bg-secondary',
                                            'bg-success',
                                            'bg-info',
                                            'bg-warning',
                                            'bg-destructive',
                                            'bg-muted'
                                        ].map((color, i) => (
                                            <Button
                                                key={color}
                                                variant="outline"
                                                size="icon"
                                                aria-label={t('swatch', i + 1)}
                                                onClick={(event) => {
                                                    const swatch = event.currentTarget.firstElementChild
                                                    if (!swatch) return
                                                    const canvas = new OffscreenCanvas(1, 1).getContext('2d')
                                                    if (!canvas) return
                                                    canvas.fillStyle = getComputedStyle(swatch).backgroundColor
                                                    canvas.fillRect(0, 0, 1, 1)
                                                    const rgb = canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)
                                                    update({
                                                        avatar: { ...avatar, background: 'rgb(' + rgb.join(',') + ')' }
                                                    })
                                                }}
                                            >
                                                <span className={'size-5 rounded-full ' + color} />
                                            </Button>
                                        ))}
                                    </div>
                                    <Input
                                        aria-label={t('customColor')}
                                        value={avatar?.background ?? ''}
                                        placeholder={t('colorFormat')}
                                        onChange={(e) =>
                                            update({ avatar: { ...avatar, background: e.target.value || undefined } })
                                        }
                                    />
                                </Field>
                            </PopoverContent>
                        </Popover>
                        <Button variant="outline" asChild>
                            <Label
                                tabIndex={0}
                                htmlFor={uploadId}
                                className="cursor-pointer"
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault()
                                        e.currentTarget.click()
                                    }
                                }}
                            >
                                <Upload />
                                {t('uploadImage')}
                            </Label>
                        </Button>
                        <Input
                            id={uploadId}
                            className="hidden"
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            onChange={(e) => {
                                const file = e.target.files?.[0]
                                e.target.value = ''
                                if (file) upload(file)
                            }}
                        />
                        <Button
                            variant="ghost"
                            onClick={() => {
                                update({ avatar: null })
                            }}
                        >
                            {t('clear')}
                        </Button>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{t('avatarHint')}</p>
                </div>
            </div>
            <Text title={t('displayName')} value={value.title} set={(title) => update({ title })} />
            <Text
                title={t('description')}
                area
                value={value.description}
                set={(description) => update({ description })}
            />
            <Field title={t('tags')}>
                <Pending state={list} />
                {list.data && (
                    <Checks
                        items={list.data.map((tag) => [tag.id, tag.name])}
                        value={value.tags.map((tag) => tag.id)}
                        set={(ids) =>
                            update({
                                tags: ids.flatMap(
                                    (id) => [...(list.data ?? []), ...value.tags].find((tag) => tag.id === id) ?? []
                                )
                            })
                        }
                    />
                )}
            </Field>
            <Group
                title={t('identityInfo')}
                action={
                    <Badge variant="secondary">
                        <Lock />
                        {t('readOnly')}
                    </Badge>
                }
            >
                <dl className="grid grid-cols-1 gap-4 @sm:grid-cols-2">
                    <div className="grid content-start gap-1.5">
                        <dt className="text-muted-foreground">{t('internalName')}</dt>
                        <dd className="font-mono break-all">{data.name}</dd>
                    </div>
                    <div className="grid content-start gap-1.5">
                        <dt className="text-muted-foreground">{t('fileScope')}</dt>
                        <dd className="flex items-center gap-2">
                            <KeyRound className="size-4 text-muted-foreground" />
                            {data.workspaceDataScope === 'user'
                                ? t('isolatedByUser')
                                : data.workspaceDataScope === 'shared'
                                  ? t('shared')
                                  : '—'}
                        </dd>
                    </div>
                </dl>
            </Group>
        </>
    )
}

export function Basic({
    section,
    data,
    values: v,
    patch,
    upload
}: {
    section: string
    data: Snapshot
    values: Values
    patch: Patch
    upload: (file: File) => void
}) {
    const { t, local } = useText()
    const { models, conversation: c, files: f, memory: m, speech: s } = v
    const availableViews = useData('views', workbenchViews, {}, section === 'conversation')
    const questions = c.opener.questions
    const opener = (value: Partial<typeof c.opener>) =>
        patch('conversation', { ...c, opener: { ...c.opener, ...value } })

    switch (section) {
        case 'general':
            return <General data={data} value={v.general} patch={patch} upload={upload} />
        case 'models':
            return <Models models={models} patch={patch} />
        case 'conversation':
            return (
                <>
                    <Toggle
                        icon={MessageSquare}
                        title={t('welcomeMessage')}
                        value={c.opener.enabled}
                        set={(enabled) => opener({ enabled })}
                    />
                    <Text title={t('message')} area value={c.opener.message} set={(message) => opener({ message })} />
                    <Group
                        title={t('starters')}
                        action={
                            <Button
                                variant="outline"
                                disabled={questions.length >= 10}
                                onClick={() => opener({ questions: [...questions, { label: '', prompt: '' }] })}
                            >
                                <Plus />
                                {t('addQuestion')}
                            </Button>
                        }
                    >
                        {questions.map((q, i) => (
                            <div
                                key={i}
                                className="grid min-w-0 grid-cols-1 items-end gap-3 rounded-xl bg-muted/45 p-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)_auto] [&_input]:bg-background"
                            >
                                <Text
                                    title={t('optionalLabel')}
                                    value={q.label}
                                    set={(label) =>
                                        opener({ questions: questions.map((p, j) => (i === j ? { ...q, label } : p)) })
                                    }
                                />
                                <Field title={t('starterType')}>
                                    <Select
                                        value={starterKind(q)}
                                        onValueChange={(kind) => {
                                            if (!['prompt', 'url', 'view'].includes(kind)) return
                                            const next = updateStarter(q, kind as StarterKind, starterValue(q))
                                            opener({ questions: questions.map((p, j) => (i === j ? next : p)) })
                                        }}
                                    >
                                        <SelectTrigger aria-label={t('starterType')} className="h-9 bg-background">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent position="popper" align="start">
                                            <SelectItem value="prompt">{t('starterTypePrompt')}</SelectItem>
                                            <SelectItem value="url">{t('starterTypeUrl')}</SelectItem>
                                            <SelectItem value="view">{t('starterTypeView')}</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </Field>
                                {starterKind(q) === 'view' ? (
                                    <Field title={t('starterViewKey')}>
                                        <Select
                                            value={q.viewKey}
                                            onValueChange={(value) => {
                                                const next = updateStarter(q, 'view', value)
                                                opener({ questions: questions.map((p, j) => (i === j ? next : p)) })
                                            }}
                                        >
                                            <SelectTrigger
                                                aria-label={t('starterViewKey')}
                                                className="h-9 w-full min-w-0 bg-background"
                                            >
                                                <SelectValue
                                                    placeholder={
                                                        availableViews.loading
                                                            ? t('loadingViews')
                                                            : t('selectWorkbenchView')
                                                    }
                                                >
                                                    {availableViews.data?.find((view) => view.key === q.viewKey) ? (
                                                        <span className="flex min-w-0 items-center gap-2">
                                                            <ProviderAvatar
                                                                icon={
                                                                    availableViews.data.find(
                                                                        (view) => view.key === q.viewKey
                                                                    )?.icon
                                                                }
                                                                fallback={LayoutDashboard}
                                                                compact
                                                            />
                                                            <span className="truncate">
                                                                {local(
                                                                    availableViews.data.find(
                                                                        (view) => view.key === q.viewKey
                                                                    )?.title,
                                                                    q.viewKey
                                                                )}
                                                            </span>
                                                        </span>
                                                    ) : q.viewKey ? (
                                                        <span className="truncate text-muted-foreground">
                                                            {t('viewUnavailable')}
                                                        </span>
                                                    ) : undefined}
                                                </SelectValue>
                                            </SelectTrigger>
                                            <SelectContent
                                                position="popper"
                                                align="start"
                                                className="w-(--radix-select-trigger-width) min-w-0 max-w-(--radix-select-content-available-width)"
                                            >
                                                {q.viewKey &&
                                                availableViews.data &&
                                                !availableViews.data.some((view) => view.key === q.viewKey) ? (
                                                    <SelectItem value={q.viewKey} disabled>
                                                        {t('viewUnavailable')}
                                                    </SelectItem>
                                                ) : null}
                                                {availableViews.data?.length ? (
                                                    availableViews.data.map((view) => (
                                                        <SelectItem key={view.key} value={view.key}>
                                                            <span className="flex min-w-0 items-center gap-2">
                                                                <ProviderAvatar
                                                                    icon={view.icon}
                                                                    fallback={LayoutDashboard}
                                                                    compact
                                                                />
                                                                <span className="min-w-0 truncate">
                                                                    {local(view.title, view.key)}
                                                                </span>
                                                            </span>
                                                        </SelectItem>
                                                    ))
                                                ) : (
                                                    <SelectItem value="__no-workbench-view__" disabled>
                                                        {availableViews.error ? t('loadFailed') : t('noWorkbenchViews')}
                                                    </SelectItem>
                                                )}
                                            </SelectContent>
                                        </Select>
                                    </Field>
                                ) : (
                                    <Text
                                        title={starterKind(q) === 'url' ? t('starterUrl') : t('prompt')}
                                        value={starterValue(q)}
                                        set={(value) => {
                                            const next = updateStarter(q, starterKind(q), value)
                                            opener({ questions: questions.map((p, j) => (i === j ? next : p)) })
                                        }}
                                    />
                                )}
                                <Sort
                                    i={i}
                                    n={questions.length}
                                    onMove={(to) => opener({ questions: move(questions, i, to) })}
                                    remove={() => opener({ questions: questions.filter((_, j) => i !== j) })}
                                />
                            </div>
                        ))}
                    </Group>
                    <Group title={t('autoReply')} icon={Sparkles}>
                        <Toggle
                            title={t('frequentQuestions')}
                            value={c.frequentQuestions}
                            set={(frequentQuestions) => patch('conversation', { ...c, frequentQuestions })}
                        />
                        <Toggle
                            title={t('followUps')}
                            value={c.suggestion.enabled}
                            set={(enabled) => patch('conversation', { ...c, suggestion: { ...c.suggestion, enabled } })}
                        />
                        <Text
                            title={t('followUpPrompt')}
                            area
                            value={c.suggestion.prompt}
                            set={(prompt) => patch('conversation', { ...c, suggestion: { ...c.suggestion, prompt } })}
                        />
                        <Toggle
                            title={t('generateTitles')}
                            value={c.title.enabled}
                            set={(enabled) => patch('conversation', { ...c, title: { ...c.title, enabled } })}
                        />
                        <Text
                            title={t('titleInstructions')}
                            area
                            value={c.title.instruction}
                            set={(instruction) => patch('conversation', { ...c, title: { ...c.title, instruction } })}
                        />
                    </Group>
                </>
            )
        case 'workbench':
            return <Appearance value={v.workbench} patch={patch} />
        case 'files':
            return <Files value={f} patch={patch} />
        case 'memory':
            return <Memory value={m} patch={patch} />
        case 'speech':
            return (
                <div className="grid min-w-0 grid-cols-1 gap-4 @2xl:grid-cols-2">
                    <div className="grid min-w-0 grid-cols-1 content-start gap-5 rounded-xl border p-4 @lg:p-5">
                        <Toggle
                            icon={AudioLines}
                            title={t('textToSpeech')}
                            hint={t('speechOut')}
                            value={s.ttsEnabled}
                            set={(ttsEnabled) => patch('speech', { ...s, ttsEnabled })}
                        />
                        <ModelPicker
                            title={t('speechModel')}
                            type="tts"
                            value={s.ttsModel}
                            set={(ttsModel) => patch('speech', { ...s, ttsModel })}
                        />
                    </div>
                    <div className="grid min-w-0 grid-cols-1 content-start gap-5 rounded-xl border p-4 @lg:p-5">
                        <Toggle
                            icon={Mic}
                            title={t('speechToText')}
                            hint={t('speechIn')}
                            value={s.sttEnabled}
                            set={(sttEnabled) => patch('speech', { ...s, sttEnabled })}
                        />
                        <ModelPicker
                            title={t('transcriptionModel')}
                            type="speech2text"
                            value={s.sttModel}
                            set={(sttModel) => patch('speech', { ...s, sttModel })}
                        />
                    </div>
                </div>
            )
        default:
            return null
    }
}
