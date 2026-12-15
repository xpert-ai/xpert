import { resolveI18nText } from '@cloud/app/@core'

export function localizedCatalogText(value: unknown, language: string): string {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        return resolveI18nText(parsed, language) ?? trimmed
      } catch {
        return trimmed
      }
    }
  }
  return resolveI18nText(value, language) ?? ''
}
