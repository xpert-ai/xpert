import { createInstance } from 'i18next'
import en from './locales/en.json'
import zh from './locales/zh-Hans.json'

export type Locale = 'en-US' | 'zh-Hans'
const aliases: Readonly<Record<string, Locale>> = {
  en: 'en-US',
  'en-us': 'en-US',
  'en-gb': 'en-US',
  zh: 'zh-Hans',
  'zh-hans': 'zh-Hans',
  'zh-cn': 'zh-Hans',
  'zh-sg': 'zh-Hans'
}
export const normalizeLocale = (value: string): Locale => aliases[value.replace(/_/g, '-').toLowerCase()] ?? 'en-US'
type MessageKey = Exclude<keyof typeof en, 'status'> | `status.${keyof typeof en.status}`
type Interpolations = {
  recordCount: { title: string; count: number }
  revision: { value: number }
  progress: { value: string }
  result: { value: string }
  publishedRevision: { value: string }
  adoption: { value: string }
  pageNumber: { current: number; total: number }
  fileBytes: { size: number }
  shortName: { name: string }
  readOption: { index: number; name: string; time: string }
  executionOption: { time: string; id: string }
}
export interface Labels {
  (key: Exclude<MessageKey, keyof Interpolations | 'recordCount_one' | 'recordCount_other'>): string
  <K extends keyof Interpolations>(key: K, values: Interpolations[K]): string
  formatDate(value: string): string
}
const cache = new Map<Locale, Labels>()
export function labels(locale: Locale): Labels {
  const cached = cache.get(locale)
  if (cached) return cached
  const engine = createInstance()
  void engine.init({
    lng: locale,
    fallbackLng: 'en-US',
    initImmediate: false,
    resources: { 'en-US': { translation: en }, 'zh-Hans': { translation: zh } },
    interpolation: { escapeValue: false }
  })
  const translate: Labels = Object.assign(
    (key: MessageKey, values?: Interpolations[keyof Interpolations]) => engine.t(key, values),
    {
      formatDate: (value: string) =>
        new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
    }
  )
  cache.set(locale, translate)
  return translate
}
function isStatus(value: string): value is keyof typeof en.status {
  return Object.prototype.hasOwnProperty.call(en.status, value)
}
export const statusLabel = (value: string, text: Labels) =>
  isStatus(value) ? text(`status.${value}`) : text('unknownStatus')
