const units = [
  ['year', 365 * 86400],
  ['month', 30 * 86400],
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1]
] as const

export function formatDisplayTime(value: string, locale?: string, now = Date.now()) {
  const date = new Date(value)
  const seconds = (date.getTime() - now) / 1000
  const [unit, duration] = units.find(([, duration]) => Math.abs(seconds) >= duration) ?? units[units.length - 1]
  return {
    relative: new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.trunc(seconds / duration), unit),
    exact: date.toLocaleString(locale, { dateStyle: 'full', timeStyle: 'long' })
  }
}
