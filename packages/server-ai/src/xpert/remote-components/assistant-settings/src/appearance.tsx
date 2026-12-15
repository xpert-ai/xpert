import { useId } from 'react'
import { z } from 'zod'
import { Label, RadioGroup, RadioGroupItem, ToggleGroup, ToggleGroupItem } from '@xpert-ai/shadcn-ui'
import {
    type RoundedIcon,
    BookOpen,
    CalendarClock,
    CalendarPlus,
    Check,
    ChevronRight,
    ClipboardCheck,
    FileSpreadsheet,
    FolderOpen,
    Folders,
    GitBranch,
    GitPullRequest,
    Inbox,
    MessageSquareShare,
    PanelRight,
    PanelTop,
    Terminal,
    WandSparkles
} from '@/icons/hugeicons'
import { label, type Patch, type Values } from './model'
import { useText } from './i18n'
import { Choice, Group, Pending, useData } from './ui'

const views = z.array(z.object({ key: z.string(), title: label }))

// Match registered view keys only. Extension artwork can use a different icon family.
const viewIcons = new Map<string, RoundedIcon>([
    ['knowledgebase_workbench__knowledgebase_workbench', BookOpen],
    ['code_review.provider__code_review.workspace', GitPullRequest],
    ['platform.conversation-map__topics', GitBranch],
    ['platform.event-inbox__inbox', Inbox],
    ['SkillFeedback__my-skills', MessageSquareShare],
    ['office.files__office.file', FileSpreadsheet],
    ['platform.coding-execution__execution', Terminal],
    ['platform.agent-results__results', ClipboardCheck],
    ['platform.project-list__list', Folders],
    ['platform.workspace-files__files', FolderOpen],
    ['platform.scheduler__detail', CalendarClock],
    ['platform.scheduler__create', CalendarPlus]
])

function renderViewIcon(key: string) {
    const Icon = key ? (viewIcons.get(key) ?? PanelRight) : WandSparkles
    return <Icon className="size-4 shrink-0" aria-hidden />
}

const modes = ['inherit', 'transcript', 'bubbles'] as const
type Mode = (typeof modes)[number]
function MessagePreview({ mode }: { mode: Mode }) {
    return (
        <span
            aria-hidden
            className="flex h-24 w-full flex-col justify-center gap-2 rounded-lg border bg-background px-3 py-2 text-foreground shadow-xs"
        >
            {mode === 'inherit' ? (
                <span className="relative mx-auto grid w-24 max-w-full place-items-center">
                    <PanelTop className="size-10 text-muted-foreground/75" />
                    <span className="absolute right-2 -bottom-1 rounded-full bg-background p-1 text-info">
                        <WandSparkles className="size-4" />
                    </span>
                </span>
            ) : (
                <>
                    <span className="flex h-4 w-1/2 items-center self-end rounded-lg rounded-br-sm bg-info/15 px-2">
                        <span className="h-1 w-full rounded-full bg-info/55" />
                    </span>
                    <span className="flex items-start gap-1.5">
                        <span className="mt-0.5 size-2.5 shrink-0 rounded-full bg-info/50" />
                        {mode === 'transcript' ? (
                            <span className="grid flex-1 gap-1">
                                <span className="h-1 w-3/4 rounded-full bg-foreground/30" />
                                <span className="h-1 w-1/2 rounded-full bg-foreground/20" />
                                <span className="flex h-4 w-4/5 items-center gap-1 rounded border bg-muted/50 px-1">
                                    <ChevronRight className="size-2.5 text-muted-foreground" />
                                    <span className="h-1 w-1/2 rounded bg-foreground/20" />
                                </span>
                                <span className="h-1 w-2/3 rounded-full bg-foreground/25" />
                            </span>
                        ) : (
                            <span className="grid w-2/3 gap-1">
                                <span className="grid gap-1 rounded-lg rounded-tl-sm bg-muted px-2 py-1.5">
                                    <span className="h-1 rounded-full bg-foreground/30" />
                                    <span className="h-1 w-2/3 rounded-full bg-foreground/20" />
                                </span>
                                <span className="w-2/3 rounded-lg rounded-tl-sm bg-muted px-2 py-1.5">
                                    <span className="block h-1 rounded-full bg-foreground/25" />
                                </span>
                            </span>
                        )}
                    </span>
                </>
            )}
        </span>
    )
}

function MessageStyles({ value, set }: { value: string | null; set: (mode: string | null) => void }) {
    const { t } = useText()
    const id = useId()
    return (
        <Group title={t('messages')}>
            <RadioGroup
                aria-label={t('messages')}
                className="grid grid-cols-1 gap-3 @sm:grid-cols-3"
                value={value ?? 'inherit'}
                onValueChange={(mode) => set(mode === 'inherit' ? null : mode)}
            >
                {modes.map((mode) => (
                    <Label
                        key={mode}
                        htmlFor={id + mode}
                        className="grid min-w-0 cursor-pointer grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 rounded-xl border bg-muted/40 p-2.5 transition-colors hover:bg-muted/80 has-focus-visible:ring-2 has-focus-visible:ring-ring has-[[aria-checked=true]]:border-info has-[[aria-checked=true]]:bg-info/5 has-[[aria-checked=true]]:ring-1 has-[[aria-checked=true]]:ring-info @sm:grid-cols-1 @sm:content-start @sm:pb-3"
                    >
                        <MessagePreview mode={mode} />
                        <span className="grid min-w-0 gap-1.5 px-1">
                            <span className="flex items-center gap-2 font-medium leading-normal">
                                <RadioGroupItem id={id + mode} aria-label={t(mode)} value={mode} />
                                {t(mode)}
                            </span>
                            <span className="text-xs leading-relaxed font-normal text-muted-foreground">
                                {t(`messageHint.${mode}`)}
                            </span>
                        </span>
                    </Label>
                ))}
            </RadioGroup>
        </Group>
    )
}

const layouts = [
    ['chatkit-maximized', 'layoutChat'],
    ['two-columns', 'layoutSplit'],
    ['overlay-dialog', 'layoutOverlay'],
    ['workbench-maximized', 'layoutWorkbench']
] as const

function LayoutPreview({ layout, bubbles }: { layout: (typeof layouts)[number][0]; bubbles: boolean }) {
    const overlay = layout === 'overlay-dialog'
    return (
        <span
            aria-hidden
            className="relative flex h-24 w-full overflow-hidden rounded-lg border bg-background shadow-xs"
        >
            {layout !== 'workbench-maximized' && (
                <span
                    data-preview="chat"
                    className={
                        overlay
                            ? 'absolute inset-y-2 right-2 z-10 flex w-[46%] flex-col justify-between rounded-md border border-foreground/15 bg-background p-1.5 shadow-md'
                            : 'flex min-w-0 flex-1 flex-col justify-between gap-1.5 px-2 py-2.5'
                    }
                >
                    <span className="flex items-center gap-1.5">
                        <span className="size-2 rounded-full bg-info/60" />
                        <span className="h-1 w-1/2 rounded-full bg-foreground/25" />
                    </span>
                    <span
                        className={
                            bubbles
                                ? 'h-3 w-2/3 self-end rounded-md rounded-br-sm bg-info/30'
                                : 'h-1.5 w-2/3 self-end rounded-full bg-info/40'
                        }
                    />
                    <span className="grid gap-1">
                        <span className="h-1 w-4/5 rounded-full bg-foreground/25" />
                        <span className="h-1 w-1/2 rounded-full bg-foreground/15" />
                    </span>
                    <span className="flex h-3.5 items-center justify-end rounded border pr-1">
                        <span className="size-1.5 rounded-full bg-info" />
                    </span>
                </span>
            )}
            {layout !== 'chatkit-maximized' && (
                <span
                    data-preview="workbench"
                    className={'min-w-0 flex-1 bg-muted/50 p-2' + (layout === 'two-columns' ? ' border-l' : '')}
                >
                    <span className="mb-2 flex gap-1">
                        <span className="h-1.5 w-1/3 rounded-sm bg-info/55" />
                        <span className="h-1.5 w-1/4 rounded-sm bg-foreground/15" />
                    </span>
                    <span className="flex h-3/5 items-end gap-1 border-b border-foreground/15 px-1">
                        {['h-1/3', 'h-2/3', 'h-1/2', 'h-full', 'h-4/5'].map((h) => (
                            <span key={h} className={h + ' flex-1 rounded-t-sm bg-info/40'} />
                        ))}
                    </span>
                </span>
            )}
        </span>
    )
}

export function Appearance({ value: v, patch }: { value: Values['workbench']; patch: Patch }) {
    const { t, local } = useText()
    const state = useData('views', views)
    return (
        <>
            <Group title={t('initialLayout')}>
                <ToggleGroup
                    type="single"
                    aria-label={t('initialLayout')}
                    value={v.initialLayout}
                    onValueChange={(initialLayout) => {
                        if (initialLayout) patch('workbench', { ...v, initialLayout })
                    }}
                    className="grid w-full grid-cols-2 items-stretch gap-3 @2xl:grid-cols-4"
                >
                    {layouts.map(([id, name]) => (
                        <ToggleGroupItem
                            key={id}
                            value={id}
                            aria-label={t(name)}
                            className="relative grid h-auto min-w-0 grid-cols-1 content-start gap-3 rounded-xl border bg-muted/40 p-2.5 pb-3 text-sm whitespace-normal data-[state=on]:border-info data-[state=on]:bg-info/5 data-[state=on]:text-info data-[state=on]:ring-1 data-[state=on]:ring-info"
                        >
                            <LayoutPreview layout={id} bubbles={v.messagePresentation === 'bubbles'} />
                            <span className="flex items-center justify-center gap-1">
                                {id === v.initialLayout && <Check />}
                                {t(name)}
                            </span>
                        </ToggleGroupItem>
                    ))}
                </ToggleGroup>
            </Group>
            <MessageStyles
                value={v.messagePresentation}
                set={(messagePresentation) => patch('workbench', { ...v, messagePresentation })}
            />
            <div className="grid min-w-0 grid-cols-1 gap-2 border-t pt-5">
                <Choice
                    icon={renderViewIcon}
                    title={t('defaultView')}
                    description={t('defaultViewHint')}
                    value={v.defaultViewKey}
                    empty={t('automatic')}
                    options={(state.data ?? []).map((m) => [m.key, local(m.title, m.key)])}
                    set={(k) => patch('workbench', { ...v, defaultViewKey: k || null })}
                />
                <Pending state={state} />
            </div>
        </>
    )
}
