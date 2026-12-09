import { localizedText } from '../../electron/i18n/index.mjs'
import { useEffect, useState } from 'react'
import type { OutputPreference } from '@xpert-ai/contracts'
import { Button, Input } from '@xpert-ai/shadcn-ui'
import { ChannelConfiguration } from './ChannelConfiguration'
import { invoke } from '../host'
import { t, useLocale } from '../i18n'
import type { HostMethods } from '../types'

export function OutputPreferences() {
  const locale = useLocale()
  const [data, setData] = useState<HostMethods['notificationPreferences']['output'] | null>(null)
  const [draft, setDraft] = useState<OutputPreference | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [hours, setHours] = useState({ start: '', end: '', zone: '' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    setFailed(false)
    void invoke('notificationPreferences', undefined)
      .then((value) => {
        if (current) setData(value)
      })
      .catch(() => {
        if (current) setFailed(true)
      })
    return () => {
      current = false
    }
  }, [attempt])
  const edit = (kind: string, channel: OutputPreference['channel']) => {
    const saved = data?.preferences.find((p) => p.kind === kind && p.channel === channel)
    setDraft(
      saved ?? {
        kind,
        channel,
        enabled: channel === 'in_app' || !!data?.kinds.find((k) => k.key === kind)?.applicationManaged,
        quiet: null,
        delivery:
          channel === 'in_app'
            ? null
            : {
                enabled: true,
                configVersion: data?.channels.find((c) => c.channel === channel)?.configVersion ?? 1,
                config: data?.channels.find((c) => c.channel === channel)?.defaults ?? {}
              }
      }
    )
    setHours(saved?.quiet ?? { start: '', end: '', zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  }
  const save = async (enabled: boolean) => {
    if (!draft || !data || busy) return
    const next = {
      ...draft,
      enabled,
      quiet: enabled && (hours.start || hours.end) ? hours : null,
      delivery:
        draft.channel !== 'in_app' && !data.kinds.find((k) => k.key === draft.kind)?.applicationManaged
          ? draft.delivery
            ? { ...draft.delivery, enabled }
            : null
          : null
    }
    setBusy(true)
    setFailed(false)
    try {
      await invoke('notificationSavePreference', next)
      setData({
        ...data,
        preferences: [...data.preferences.filter((p) => p.kind !== next.kind || p.channel !== next.channel), next]
      })
      setDraft(null)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="space-y-2">
      {!data && !failed && <p role="status">{t('Loading…')}</p>}
      {!data && failed && (
        <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
          {t('Retry')}
        </Button>
      )}
      {data?.kinds.map((kind) => (
        <div key={kind.key}>
          <h4>{localizedText(kind.label, locale)}</h4>
          {(kind.channels ?? ['in_app', ...data.channels.map((c) => c.channel)]).map((channel) => {
            const enabled =
              data.preferences.find((p) => p.kind === kind.key && p.channel === channel)?.enabled ??
              (channel === 'in_app' || !!kind.applicationManaged)
            return (
              <Button key={channel} variant="ghost" disabled={busy} onClick={() => edit(kind.key, channel)}>
                {channel === 'in_app'
                  ? t('In-app')
                  : localizedText(data.channels.find((c) => c.channel === channel)?.label, locale) || channel}{' '}
                · {t(enabled ? 'On' : 'Off')}
              </Button>
            )
          })}
        </div>
      ))}
      {draft && data && (
        <div className="grid gap-2">
          {!data.kinds.find((k) => k.key === draft.kind)?.applicationManaged &&
            data.channels
              .filter((c) => c.channel === draft.channel)
              .map((channel) => (
                <ChannelConfiguration
                  key={channel.channel}
                  form={channel}
                  value={draft.delivery?.config ?? channel.defaults}
                  disabled={busy}
                  onChange={(config) =>
                    setDraft({
                      ...draft,
                      delivery: { enabled: draft.enabled, configVersion: channel.configVersion, config }
                    })
                  }
                />
              ))}
          {(['zone', 'start', 'end'] as const).map((field) => (
            <label key={field}>
              {t({ zone: 'Time zone', start: 'Quiet hours start', end: 'Quiet hours end' }[field])}
              <Input
                type={field === 'zone' ? 'text' : 'time'}
                value={hours[field]}
                onChange={(e) => setHours({ ...hours, [field]: e.target.value })}
              />
            </label>
          ))}
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => save(true)}>
              {t('Enable and save')}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => save(false)}>
              {t('Turn off')}
            </Button>
          </div>
        </div>
      )}
      {failed && (
        <p role="alert">{t('Could not save or load preferences. Check the time range and account binding.')}</p>
      )}
    </section>
  )
}
