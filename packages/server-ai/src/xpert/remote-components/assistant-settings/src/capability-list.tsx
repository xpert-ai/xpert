import { useId, useRef, useState } from 'react'
import { z } from 'zod'
import {
    Badge,
    Button,
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
    Switch,
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger
} from '@xpert-ai/shadcn-ui'
import { ArrowRight, ChevronDown, Puzzle } from '@/icons/hugeicons'
import { capabilityGuideSchema } from '../../../../shared/capabilities/guide.schema'
import { providerIcon, ProviderAvatar } from './identity'
import { useText } from './i18n'

export const capability = z.object({
    key: z.string(),
    icon: providerIcon,
    guide: capabilityGuideSchema(),
    label: z.string(),
    description: z.string().nullish(),
    required: z.boolean(),
    available: z.boolean(),
    reason: z.string().nullish()
})

type Option = z.output<typeof capability>
const categories = ['project', 'development', 'conversation', 'resources', 'other'] as const
const categoryOf = (item: Option) => item.guide?.category ?? 'other'

type Controls = {
    active: ReadonlySet<string>
    loading: boolean
    onToggle: (key: string, on: boolean) => void
}

export function CapabilityList({ options, ...controls }: Controls & { options: Option[] }) {
    const { t } = useText()
    const [category, setCategory] = useState<string>()
    const [expanded, setExpanded] = useState<string>()
    const focusTarget = useRef<string>()
    const byKey = new Map(options.map((item) => [item.key, item]))
    const groups = categories
        .map((name) => ({ name, items: options.filter((item) => categoryOf(item) === name) }))
        .filter(({ items }) => items.length)
    if (!groups.length) return null
    const current = groups.find(({ name }) => name === category) ?? groups[0]

    function showRelated(item: Option) {
        focusTarget.current = item.key
        setCategory(categoryOf(item))
        setExpanded(item.key)
    }

    function renderRows(items: Option[]) {
        return (
            <div className="grid min-w-0 grid-cols-1 divide-y">
                {items.map((item) => {
                    const related = (item.guide?.relatedCapabilities ?? []).flatMap(({ key, hint }) => {
                        const target = byKey.get(key)
                        return target && target !== item ? [{ target, hint }] : []
                    })
                    return (
                        <CapabilityRow
                            key={item.key}
                            item={item}
                            {...controls}
                            related={related}
                            showRelated={showRelated}
                            open={expanded === item.key}
                            onOpenChange={(open) => setExpanded(open ? item.key : undefined)}
                            onMount={(node) => {
                                if (!node || focusTarget.current !== item.key) return
                                focusTarget.current = undefined
                                node.focus({ preventScroll: true })
                                node.scrollIntoView({ block: 'nearest' })
                            }}
                        />
                    )
                })}
            </div>
        )
    }

    if (groups.length === 1) return renderRows(current.items)
    return (
        <Tabs
            className="min-w-0 gap-4"
            value={current.name}
            onValueChange={(next) => {
                setCategory(next)
                setExpanded(undefined)
            }}
        >
            <TabsList
                variant="line"
                aria-label={t('capability.category')}
                className="w-full flex-wrap justify-start gap-x-3 gap-y-2 border-b px-0 group-data-horizontal/tabs:h-auto"
            >
                {groups.map(({ name }) => (
                    <TabsTrigger key={name} value={name} className="h-auto flex-none pb-2">
                        {t(`capability.${name}`)}
                    </TabsTrigger>
                ))}
            </TabsList>
            {groups.map(({ name, items }) => (
                <TabsContent key={name} value={name} className="min-w-0">
                    {renderRows(items)}
                </TabsContent>
            ))}
        </Tabs>
    )
}

function CapabilityRow({
    item,
    active,
    loading,
    onToggle,
    open,
    onOpenChange,
    related,
    showRelated,
    onMount
}: Controls & {
    item: Option
    open: boolean
    onOpenChange: (open: boolean) => void
    related: { target: Option; hint: string }[]
    showRelated: (item: Option) => void
    onMount: (node: HTMLDivElement | null) => void
}) {
    const { t } = useText()
    const id = useId()
    const enabled = active.has(item.key)
    const guide = item.guide
    const hasDetails = !!(guide?.examples?.length || guide?.usageNotes || related.length)
    const summary = (
        <>
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground/80">
                <ProviderAvatar icon={item.icon} fallback={Puzzle} compact />
            </span>
            <span className="grid min-w-0 flex-1 gap-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                    <span>{item.label}</span>
                    {item.required && <Badge variant="secondary">{t('required')}</Badge>}
                    {!item.available && <Badge variant="outline">{t('unavailable')}</Badge>}
                    {hasDetails && (
                        <span className="inline-flex items-center gap-0.5 text-xs font-normal text-muted-foreground group-hover:text-foreground group-aria-expanded:text-info">
                            {open
                                ? t('capability.collapse')
                                : guide?.examples?.length
                                  ? t('capability.examples')
                                  : t('capability.details')}
                            <ChevronDown className="size-3.5 group-aria-expanded:rotate-180" />
                        </span>
                    )}
                </span>
                {item.description && (
                    <span className="text-sm leading-relaxed text-muted-foreground">{item.description}</span>
                )}
                {item.reason && <span className="text-sm leading-relaxed text-warning">{item.reason}</span>}
            </span>
        </>
    )
    return (
        <Collapsible
            open={open && hasDetails}
            onOpenChange={onOpenChange}
            className="min-w-0 py-3.5 [overflow-wrap:anywhere] first:pt-0 last:pb-0"
            data-capability={item.key}
        >
            <div className="flex min-w-0 items-center gap-4" tabIndex={-1} ref={onMount}>
                {hasDetails ? (
                    <CollapsibleTrigger className="group flex min-w-0 flex-1 items-start gap-3 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring">
                        <span id={id} className="contents">
                            {summary}
                        </span>
                    </CollapsibleTrigger>
                ) : (
                    <div id={id} className="flex min-w-0 flex-1 items-start gap-3">
                        {summary}
                    </div>
                )}
                <Switch
                    className="data-checked:bg-info"
                    aria-label={item.label}
                    aria-describedby={id}
                    checked={enabled}
                    disabled={item.required || (!item.available && !enabled) || loading}
                    onCheckedChange={(on) => onToggle(item.key, on)}
                />
            </div>
            {hasDetails && (
                <CollapsibleContent className="mt-3 grid min-w-0 gap-3 rounded-xl bg-muted/50 p-3.5 text-sm leading-relaxed @md:ml-12">
                    {guide?.examples?.map(({ prompt, result }, index) => (
                        <dl
                            key={index}
                            className="grid min-w-0 grid-cols-1 gap-y-1 not-first:border-t not-first:pt-3 @md:grid-cols-[7em_minmax(0,1fr)] @md:gap-x-3 @md:gap-y-2"
                        >
                            <dt className="text-muted-foreground">{t('capability.prompt')}</dt>
                            <dd className="font-medium whitespace-pre-wrap">{prompt}</dd>
                            <dt className="text-muted-foreground">{t('capability.result')}</dt>
                            <dd className="whitespace-pre-wrap">{result}</dd>
                        </dl>
                    ))}
                    {guide?.usageNotes && (
                        <dl className="grid grid-cols-1 gap-y-1 @md:grid-cols-[7em_minmax(0,1fr)] @md:gap-x-3">
                            <dt className="text-muted-foreground">{t('capability.notes')}</dt>
                            <dd className="whitespace-pre-wrap">{guide.usageNotes}</dd>
                        </dl>
                    )}
                    {related.length > 0 && (
                        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 border-t pt-2">
                            {related.map(({ target, hint }, index) => (
                                <div key={index} className="flex min-w-0 flex-wrap items-center gap-x-2">
                                    <span className="text-muted-foreground">{hint}</span>
                                    <Button
                                        type="button"
                                        variant="link"
                                        size="sm"
                                        className="h-auto max-w-full px-0 whitespace-normal"
                                        onClick={() => showRelated(target)}
                                    >
                                        {target.label}
                                        <ArrowRight />
                                    </Button>
                                </div>
                            ))}
                        </div>
                    )}
                </CollapsibleContent>
            )}
        </Collapsible>
    )
}
