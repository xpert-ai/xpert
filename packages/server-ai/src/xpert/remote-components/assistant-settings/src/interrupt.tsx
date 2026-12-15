import { useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import { z } from 'zod'
import { Checks, Choice, Group, Text } from './ui'
import { useText } from './i18n'

const decision = z.enum(['approve', 'edit', 'reject'])
const rules = z.record(z.object({ description: z.string().default(''), allowedDecisions: z.array(decision) }))

export function Interrupt({
    title,
    value,
    tools,
    set
}: {
    title: string
    value: unknown
    tools: string[]
    set: (v: unknown) => void
}) {
    const { t } = useText()
    const [name, choose] = useState('')
    const result = rules.safeParse(value ?? {})
    if (!result.success) return <p role="alert">{t('reviewRulesHint')}</p>
    const saved = result.data
    const options = [...new Set(tools)].filter((id) => !Object.hasOwn(saved, id))
    const choices: [string, string][] = [
        ['approve', t('approve')],
        ['edit', t('edit')],
        ['reject', t('reject')]
    ]
    return (
        <Group title={title}>
            {Object.entries(saved).map(([tool, rule]) => (
                <div key={tool} className="grid gap-3 border-l pl-4">
                    <Text
                        title={tool}
                        value={rule.description}
                        set={(description) => set({ ...saved, [tool]: { ...rule, description } })}
                    />
                    <Checks
                        items={choices}
                        value={rule.allowedDecisions}
                        set={(allowedDecisions) => {
                            if (allowedDecisions.length) set({ ...saved, [tool]: { ...rule, allowedDecisions } })
                        }}
                    />
                    <Button
                        variant="outline"
                        onClick={() => {
                            const next = { ...saved }
                            delete next[tool]
                            set(next)
                        }}
                    >
                        {t('removeReviewRule')}
                    </Button>
                </div>
            ))}
            {options.length > 0 && (
                <Choice title={t('availableTools')} value={name} set={choose} options={options.map((id) => [id, id])} />
            )}
            <Text title={t('toolName')} value={name} set={choose} />
            <Button
                variant="outline"
                disabled={!name.trim() || Object.hasOwn(saved, name.trim())}
                onClick={() => {
                    set({ ...saved, [name.trim()]: { description: '', allowedDecisions: decision.options } })
                    choose('')
                }}
            >
                {t('addReviewRule')}
            </Button>
        </Group>
    )
}
