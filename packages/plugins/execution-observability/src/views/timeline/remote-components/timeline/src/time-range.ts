import { z } from 'zod/v3'

export const timeRangePresetSchema = z.enum(['1h', '6h', '24h', '7d', 'custom'])
export type TimeRangePreset = z.infer<typeof timeRangePresetSchema>
export const timeRangePresets = [
  { value: '1h', hours: 1, label: 'lastHour' },
  { value: '6h', hours: 6, label: 'last6Hours' },
  { value: '24h', hours: 24, label: 'last24Hours' },
  { value: '7d', hours: 168, label: 'last7Days' }
] as const

export function restoreTimeRangePreset(value: unknown, from: string, to: string): TimeRangePreset {
  const parsed = timeRangePresetSchema.safeParse(value)
  if (!parsed.success) return 'custom'
  const preset = timeRangePresets.find((item) => item.value === parsed.data)
  // Duration validates an explicitly saved choice; it never infers one.
  return preset && Date.parse(to) - Date.parse(from) === preset.hours * 3600000 ? preset.value : 'custom'
}

export function validTimeRange(from: number, to: number, now = Date.now()) {
  return Number.isFinite(from) && Number.isFinite(to) && to > from && to - from <= 31 * 86400000 && from < now
}

export const localTimeInput = (iso: string) => {
  const date = new Date(iso)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
