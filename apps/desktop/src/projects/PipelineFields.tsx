import type { ProjectSetupInitialPipeline, ProjectSetupInitialSettings } from '@xpert-ai/contracts'
import { Input, Textarea, Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from '@xpert-ai/shadcn-ui'
import { CatalogCombobox } from '../CatalogCombobox'
import { t } from '../i18n'
import { label } from './project-setup'

// Match visible labels and versions only. The value can contain a serialized template reference.
function matchLabel(_value: string, search: string, keywords?: string[]) {
  const text = (keywords ?? []).join(' ').toLowerCase()
  return search
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((term) => text.includes(term))
    ? 1
    : 0
}

export function Picker({
  title,
  searchLabel,
  value,
  options,
  change
}: {
  title: string
  searchLabel?: string
  value?: string
  options: { value: string; label: string }[]
  change: (value: string) => void
}) {
  return (
    <div className="space-y-1.5">
      <div className="text-sm font-medium">{title}</div>
      {searchLabel ? (
        <CatalogCombobox
          className="w-full"
          label={title}
          searchLabel={searchLabel}
          filter={matchLabel}
          placeholder={t('Choose an option')}
          value={value ?? ''}
          items={options.map((option) => ({ id: option.value, name: option.label }))}
          onChange={change}
        />
      ) : (
        <Select value={value ?? ''} onValueChange={change}>
          <SelectTrigger aria-label={title} className="w-full">
            <SelectValue placeholder={t('Choose an option')} />
          </SelectTrigger>
          <SelectContent>
            {options.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}

export function PipelineFields({
  pipeline,
  settings,
  change
}: {
  pipeline: ProjectSetupInitialPipeline
  settings: ProjectSetupInitialSettings
  change: (settings: ProjectSetupInitialSettings) => void
}) {
  const { form } = pipeline
  const budget = settings.nativeModelBudget
  if (!form.parameters?.length && !form.nativeModelBudget) return null
  const update = (key: string, value: string | number | boolean | string[]) =>
    change({ ...settings, parameters: { ...settings.parameters, [key]: value } })
  return (
    <details className="space-y-3">
      <summary className="cursor-pointer text-sm font-medium">{t('Advanced pipeline settings')}</summary>
      {form.parameters?.map((field) => {
        const { key } = field
        if (!key || !field.type) return null
        const title = label(field.label)
        const value = settings.parameters?.[key]
        const choices =
          field.type === 'choice' || field.type === 'multi_choice'
            ? (field.options ?? []).flatMap((item) =>
                item.value ? [{ value: item.value, label: label(item.label) }] : []
              )
            : []
        const values = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
        return (
          <div key={key} className="space-y-1.5 text-sm">
            {field.type === 'boolean' ? (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={value === true}
                  onChange={(event) => update(key, event.target.checked)}
                />
                {title}
              </label>
            ) : field.type === 'choice' ? (
              <Picker
                title={title}
                value={typeof value === 'string' ? value : undefined}
                options={choices}
                change={(next) => update(key, next)}
              />
            ) : field.type === 'multi_choice' ? (
              <fieldset>
                <legend className="mb-1 font-medium">{title}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {choices.map((option) => (
                    <label key={option.value} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={values.includes(option.value)}
                        onChange={(event) =>
                          update(
                            key,
                            event.target.checked
                              ? [...values, option.value]
                              : values.filter((item) => item !== option.value)
                          )
                        }
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <label className="grid gap-1.5">
                {title}
                {field.type === 'string_list' ? (
                  <Textarea
                    rows={2}
                    placeholder={t('One item per line')}
                    value={values.join('\n')}
                    onChange={(event) => update(key, event.target.value ? event.target.value.split('\n') : [])}
                  />
                ) : field.type === 'number' ? (
                  <Input
                    type="number"
                    required
                    step={field.integer ? 1 : 'any'}
                    min={field.min}
                    max={field.max}
                    value={typeof value === 'number' ? value : ''}
                    onChange={(event) => update(key, event.target.value === '' ? '' : event.target.valueAsNumber)}
                  />
                ) : (
                  field.type === 'text' && (
                    <Input
                      minLength={field.minLength}
                      maxLength={field.maxLength}
                      required={(field.minLength ?? 0) > 0}
                      value={typeof value === 'string' ? value : ''}
                      onChange={(event) => update(key, event.target.value)}
                    />
                  )
                )}
              </label>
            )}
            {field.description && <p className="text-xs text-muted-foreground">{label(field.description)}</p>}
          </div>
        )
      })}
      {budget && form.nativeModelBudget && (
        <div className="grid gap-2 sm:grid-cols-3">
          {(
            [
              ['maxCalls', t('Model call limit')],
              ['maxTokens', t('Total token limit')],
              ['reservationTokens', t('Tokens reserved per call')]
            ] as const
          ).map(([key, title]) => (
            <label key={key} className="grid gap-1 text-sm">
              {title}
              <Input
                type="number"
                min={1}
                max={form.nativeModelBudget?.[key]}
                step={1}
                required
                value={budget[key] || ''}
                onChange={(event) =>
                  change({ ...settings, nativeModelBudget: { ...budget, [key]: Number(event.target.value) } })
                }
              />
            </label>
          ))}
        </div>
      )}
    </details>
  )
}
