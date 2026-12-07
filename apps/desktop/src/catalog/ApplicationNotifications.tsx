import { localizedText } from '../../electron/i18n/index.mjs'
import { useEffect, useRef, useState } from 'react'
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@xpert-ai/shadcn-ui'
import type {
  ApplicationNotificationForm,
  ApplicationNotificationSettings,
  NotificationChannel
} from '@xpert-ai/contracts'
import type { ApplicationInput } from '../catalog-types'
import { invoke } from '../host'
import { t, useLocale } from '../i18n'
import { notificationSettingsValue } from '@xpert-ai/contracts'
import { ChannelConfiguration } from '../notifications/ChannelConfiguration'

export function ApplicationNotifications({
  app,
  channels,
  installed,
  disabled,
  onChange
}: {
  app: ApplicationInput
  channels: NotificationChannel[]
  installed: boolean
  disabled: boolean
  onChange: (value: ApplicationNotificationSettings | null) => void
}) {
  const locale = useLocale()
  const request = useRef(0)
  const [form, setForm] = useState<ApplicationNotificationForm | null>(null)
  const [draft, setDraft] = useState<ApplicationNotificationSettings | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const { pluginName, appName, installationScope } = app
  useEffect(() => {
    let active = true
    request.current++
    setSaved(false)
    onChange(null)
    setForm(null)
    setDraft(null)
    setError('')
    void invoke('applicationNotificationSettings', { pluginName, appName, installationScope })
      .then((value) => {
        if (!active) return
        setForm(value)
        setDraft(value.settings)
        onChange(value.settings)
      })
      .catch(() => {
        if (active) setError(t('Could not load notification settings.'))
      })
    return () => {
      active = false
    }
  }, [pluginName, appName, installationScope])
  const update = (value: ApplicationNotificationSettings) => {
    setDraft(value)
    onChange(value)
    setSaved(false)
  }
  const dirty = !!(
    form &&
    draft &&
    JSON.stringify(notificationSettingsValue(draft, form.channels)) !==
      JSON.stringify(notificationSettingsValue(form.settings, form.channels))
  )
  async function save() {
    if (!draft || busy || disabled || !dirty) return
    const generation = request.current
    setBusy(true)
    setError('')
    try {
      const result = await invoke('saveApplicationNotificationSettings', { ...app, notifications: draft })
      if (request.current !== generation) return
      setForm(result)
      setDraft(result.settings)
      onChange(result.settings)
      setSaved(true)
    } catch {
      if (request.current === generation) setError(t('Could not save notification settings. Reload and try again.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="@container space-y-3 border-t pt-4">
      <h3 className="font-medium">{t('Approval notifications')}</h3>
      <p className="text-sm text-muted-foreground">
        {t(
          'In-app approvals remain available. External channels use recipients’ linked accounts and notification preferences.'
        )}
      </p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {form && draft && (
        <>
          <div className="grid grid-cols-1 items-start gap-6 @2xl:grid-cols-2">
            {form.channels
              .filter((descriptor) => channels.includes(descriptor.channel))
              .map((descriptor) => {
                const entry = {
                  enabled: draft.channels[descriptor.channel]?.enabled ?? false,
                  configVersion: draft.channels[descriptor.channel]?.configVersion ?? descriptor.configVersion,
                  config: { ...descriptor.defaults, ...draft.channels[descriptor.channel]?.config }
                }
                const change = (next: typeof entry) => {
                  if (!disabled && !busy)
                    update({ ...draft, channels: { ...draft.channels, [descriptor.channel]: next } })
                }
                const label = localizedText(descriptor.label, locale)
                return (
                  <div key={descriptor.channel} className="min-w-0 space-y-3">
                    <label className="text-sm font-medium">{label}</label>
                    <Select
                      disabled={disabled || busy}
                      value={entry.enabled ? 'on' : 'off'}
                      onValueChange={(value) => {
                        if (value === 'off' || (value === 'on' && descriptor.available))
                          change({ ...entry, enabled: value === 'on' })
                      }}
                    >
                      <SelectTrigger aria-label={label}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">{t('Off')}</SelectItem>
                        {(descriptor.available || entry.enabled) && <SelectItem value="on">{t('On')}</SelectItem>}
                      </SelectContent>
                    </Select>
                    {!descriptor.available && (
                      <p className="text-sm text-muted-foreground">
                        {t('Channel unavailable. Check the installed plugin and integration permissions.')}
                      </p>
                    )}
                    {entry.enabled && (
                      <ChannelConfiguration
                        form={descriptor}
                        value={entry.config}
                        disabled={disabled || busy}
                        onChange={(config) => change({ ...entry, config })}
                      />
                    )}
                  </div>
                )
              })}
          </div>
          {installed && (
            <Button disabled={disabled || busy || !dirty} onClick={save}>
              {t('Save notification settings')}
            </Button>
          )}
          {saved && <p role="status">{t('Notification settings saved.')}</p>}
        </>
      )}
    </section>
  )
}
