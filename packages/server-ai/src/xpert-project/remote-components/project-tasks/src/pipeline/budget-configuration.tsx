import { pipelineConfigurationTexts } from './configuration-i18n'
import { Input } from '@xpert-ai/shadcn-ui'
import type { ProjectPipelineNativeModelBudget } from '@xpert-ai/contracts'

export function BudgetConfiguration({
    value,
    maximum,
    onChange,
    locale,
    disabled,
    description
}: {
    value: ProjectPipelineNativeModelBudget | undefined
    maximum: ProjectPipelineNativeModelBudget
    onChange: (value: ProjectPipelineNativeModelBudget) => void
    locale: string
    disabled: boolean
    description?: string
}) {
    const t = pipelineConfigurationTexts(locale)
    if (!value) return null
    return (
        <section className="space-y-3 border-t pt-4">
            <h3 className="text-sm font-medium">{t.budget}</h3>
            <p className="text-xs text-muted-foreground">{description ?? t.budgetHelp}</p>
            {(['maxCalls', 'maxTokens', 'reservationTokens'] as const).map((key) => (
                <div key={key} className="space-y-1.5">
                    <label htmlFor={`budget-${key}`} className="text-sm">
                        {t[key]}
                    </label>
                    <Input
                        id={`budget-${key}`}
                        type="number"
                        min={1}
                        max={maximum[key]}
                        step={1}
                        disabled={disabled}
                        value={Number.isFinite(value[key]) ? value[key] : ''}
                        onChange={(event) =>
                            onChange({ ...value, [key]: event.target.value === '' ? NaN : Number(event.target.value) })
                        }
                    />
                </div>
            ))}
        </section>
    )
}
