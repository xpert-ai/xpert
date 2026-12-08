import { localizedText } from '../../electron/i18n/index.mjs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@xpert-ai/shadcn-ui'
import type { NotificationChannelForm, NotificationConfiguration, NotificationLabel } from '@xpert-ai/contracts'
import { useLocale } from '../i18n'

/** Both settings pages consume only data from the channel provider. */
export function ChannelConfiguration({
  form,
  value,
  disabled,
  onChange
}: {
  form: NotificationChannelForm
  value: NotificationConfiguration
  disabled: boolean
  onChange: (value: NotificationConfiguration) => void
}) {
  const locale = useLocale()
  const label = (value: NotificationLabel) => localizedText(value, locale)
  return (
    <div className="space-y-3">
      {form.fields.map((field) => (
        <div key={field.key} className="space-y-1">
          <label className="text-sm">{label(field.label)}</label>
          <Select
            disabled={disabled || !form.available}
            value={value[field.key] ?? form.defaults[field.key] ?? ''}
            onValueChange={(selection) => {
              if (!disabled && form.available && selection !== null && field.options.some((o) => o.value === selection))
                onChange({ ...form.defaults, ...value, [field.key]: selection })
            }}
          >
            <SelectTrigger aria-label={label(field.label)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {field.options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {label(option.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ))}
    </div>
  )
}
