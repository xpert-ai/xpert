import { useState } from 'react'
import { Button, Label } from '@xpert-ai/shadcn-ui'
import { BookOpen, Check, ListFilter } from '@/icons/hugeicons'
import { useText } from './i18n'
import { Empty, Find } from './ui'

type Props = {
    title: string
    skills: { id: string; name: string }[]
    value: string[]
    set: (ids: string[]) => void
}

export function SkillPicker({ title, skills, value, set }: Props) {
    const { t } = useText()
    const [query, search] = useState('')
    const [selectedOnly, filter] = useState(false)
    const selected = new Set(value)
    const catalog = new Map(skills.map(({ id, name }) => [id, name]))
    // Keep previously assigned IDs visible even if the workspace no longer lists them.
    for (const id of selected) if (!catalog.has(id)) catalog.set(id, id)
    const term = query.trim().toLowerCase()
    const results = Array.from(catalog).filter(
        ([id, name]) => (!selectedOnly || selected.has(id)) && name.toLowerCase().includes(term)
    )
    return (
        <div role="group" aria-label={title} className="grid min-w-0 grid-cols-1 gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="leading-normal">{title}</Label>
                <span aria-live="polite" className="text-xs font-medium text-muted-foreground tabular-nums">
                    {t('selectedCount', selected.size)}
                </span>
            </div>
            {!!catalog.size && (
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                    <Find title={t('searchSkills')} query={query} set={search} />
                    <Button
                        variant="outline"
                        size="lg"
                        aria-pressed={selectedOnly}
                        className="aria-pressed:border-info/40 aria-pressed:bg-info/10 aria-pressed:text-info dark:aria-pressed:border-info/70 dark:aria-pressed:bg-info/20 dark:aria-pressed:text-foreground"
                        onClick={() => filter(!selectedOnly)}
                    >
                        <ListFilter />
                        {t('selectedOnly')}
                    </Button>
                </div>
            )}
            <div className={catalog.size > 8 ? 'h-72' : undefined}>
                {results.length ? (
                    <div className="-mx-1 grid max-h-72 grid-cols-1 content-start gap-2 overflow-y-auto p-1 @md:grid-cols-2">
                        {results.map(([id, name]) => {
                            const checked = selected.has(id)
                            return (
                                <Button
                                    key={id}
                                    variant="outline"
                                    aria-pressed={checked}
                                    className="group h-auto min-h-12 min-w-0 justify-start gap-2.5 py-2.5 text-left leading-snug whitespace-normal shadow-none aria-pressed:border-info/40 aria-pressed:bg-info/5 hover:aria-pressed:bg-info/10 dark:aria-pressed:border-info/70 dark:aria-pressed:bg-info/15 dark:hover:aria-pressed:bg-info/20"
                                    onClick={() => set(checked ? value.filter((k) => k !== id) : [...value, id])}
                                >
                                    <BookOpen className="text-muted-foreground group-aria-pressed:text-info" />
                                    <span className="min-w-0 flex-1 wrap-anywhere">{name}</span>
                                    <span className="grid size-4 shrink-0 place-items-center rounded-sm border border-input group-aria-pressed:border-info group-aria-pressed:bg-info group-aria-pressed:text-background dark:group-aria-pressed:text-foreground">
                                        {checked && <Check className="size-3" />}
                                    </span>
                                </Button>
                            )
                        })}
                    </div>
                ) : (
                    <Empty icon={BookOpen}>
                        {t(
                            !catalog.size
                                ? 'noOptions'
                                : selectedOnly && !selected.size
                                  ? 'noSelectedSkills'
                                  : 'noMatches'
                        )}
                    </Empty>
                )}
            </div>
        </div>
    )
}
